const assert = require('node:assert/strict');
const test = require('node:test');
const {
    calculateMpesaAmount,
    getDarajaTimestamp,
    getMpesaConfig,
    interpretStkCallback,
    initiateStkPush,
    normalizeKenyanPhone,
} = require('../mpesa');

const configEnv = {
    MPESA_ENV: 'production',
    MPESA_CONSUMER_KEY: 'test-consumer-key',
    MPESA_CONSUMER_SECRET: 'test-consumer-secret',
    MPESA_SHORTCODE: '123456',
    MPESA_PASSKEY: 'test-passkey',
    MPESA_SHORTCODE_TYPE: 'till',
    MPESA_CALLBACK_URL: 'https://pos.example.com/api/mpesa/callback',
};

test('normalizes Kenyan mobile numbers and rejects invalid numbers', () => {
    assert.equal(normalizeKenyanPhone('0712 345 678'), '254712345678');
    assert.equal(normalizeKenyanPhone('+254 112 345 678'), '254112345678');
    assert.throws(() => normalizeKenyanPhone('071234567'), /valid Kenyan mobile number/);
});

test('rounds M-Pesa amounts to the nearest shilling and tracks the adjustment', () => {
    assert.deepEqual(calculateMpesaAmount(10049), {
        amountKes: 100,
        chargedMinor: 10000,
        roundingMinor: -49,
    });
    assert.deepEqual(calculateMpesaAmount(10050), {
        amountKes: 101,
        chargedMinor: 10100,
        roundingMinor: 50,
    });
});

test('requires a public HTTPS callback and credentials', () => {
    assert.throws(() => getMpesaConfig({}), /not configured/);
    assert.throws(() => getMpesaConfig({
        ...configEnv,
        MPESA_CALLBACK_URL: 'http://pos.example.com/api/mpesa/callback',
    }), /public HTTPS URL/);
    assert.throws(() => getMpesaConfig({
        ...configEnv,
        MPESA_CALLBACK_URL: 'https://127.0.0.1/api/mpesa/callback',
    }), /public HTTPS URL/);
    assert.equal(getMpesaConfig(configEnv).transactionType, 'CustomerBuyGoodsOnline');
});

test('formats Daraja timestamps in the Nairobi timezone', () => {
    assert.equal(getDarajaTimestamp(new Date('2024-01-02T00:00:00.000Z')), '20240102030000');
});

test('accepts only successful callbacks matching the expected amount and phone', () => {
    const callback = {
        MerchantRequestID: 'mock-merchant',
        ResultCode: 0,
        ResultDesc: 'The service request is processed successfully.',
        CallbackMetadata: {
            Item: [
                { Name: 'Amount', Value: 101 },
                { Name: 'MpesaReceiptNumber', Value: 'QAB123XYZ' },
                { Name: 'PhoneNumber', Value: 254712345678 },
            ],
        },
    };
    const expectedPayment = {
        amountMinor: 10100,
        phoneNumber: '254712345678',
        merchantRequestId: 'mock-merchant',
    };

    assert.deepEqual(interpretStkCallback(callback, expectedPayment), {
        status: 'SUCCESS',
        resultCode: 0,
        receipt: 'QAB123XYZ',
        resultDescription: 'The service request is processed successfully.',
    });
    assert.equal(interpretStkCallback(callback, {
        ...expectedPayment,
        amountMinor: 10000,
    }).status, 'REVIEW');
    assert.equal(interpretStkCallback(callback, {
        ...expectedPayment,
        merchantRequestId: 'different-merchant',
    }).status, 'REVIEW');
    assert.equal(interpretStkCallback({
        MerchantRequestID: 'mock-merchant',
        ResultCode: 1032,
        ResultDesc: 'Request cancelled by user.',
    }, expectedPayment).status, 'FAILED');
});

test('builds a Till STK request using mocked Daraja responses', async () => {
    const config = getMpesaConfig(configEnv);
    const calls = [];
    const httpClient = {
        get: async (url, options) => {
            calls.push({ method: 'get', url, options });
            return { data: { access_token: 'mock-access-token' } };
        },
        post: async (url, body, options) => {
            calls.push({ method: 'post', url, body, options });
            return {
                data: {
                    ResponseCode: '0',
                    CheckoutRequestID: 'ws_CO_mock',
                    MerchantRequestID: 'mock-merchant',
                    CustomerMessage: 'Prompt sent',
                },
            };
        },
    };

    const result = await initiateStkPush(
        config,
        { phoneNumber: '254712345678', amountKes: 101, accountReference: 'POS123' },
        httpClient,
        new Date('2024-01-02T00:00:00.000Z')
    );

    assert.equal(result.checkoutRequestId, 'ws_CO_mock');
    assert.equal(calls[0].url, 'https://api.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials');
    assert.equal(calls[1].url, 'https://api.safaricom.co.ke/mpesa/stkpush/v1/processrequest');
    assert.equal(calls[1].body.TransactionType, 'CustomerBuyGoodsOnline');
    assert.equal(calls[1].body.Amount, 101);
    assert.equal(calls[1].body.PhoneNumber, '254712345678');
    assert.equal(calls[1].body.Timestamp, '20240102030000');
    assert.equal(calls[1].body.Password, Buffer.from('123456test-passkey20240102030000').toString('base64'));
    assert.equal(calls[1].options.headers.Authorization, 'Bearer mock-access-token');
});

test('treats a timed-out STK request as an unknown outcome', async () => {
    const httpClient = {
        get: async () => ({ data: { access_token: 'mock-access-token' } }),
        post: async () => { throw new Error('simulated timeout'); },
    };
    await assert.rejects(
        initiateStkPush(
            getMpesaConfig(configEnv),
            { phoneNumber: '254712345678', amountKes: 101, accountReference: 'POS123' },
            httpClient
        ),
        (error) => error.code === 'MPESA_OUTCOME_UNKNOWN'
    );
});
