const axios = require('axios');
const net = require('node:net');

function isPrivateCallbackHost(hostname) {
    const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
    if (net.isIP(host) === 4) {
        const [first, second] = host.split('.').map(Number);
        return first === 10 || first === 127 || first === 0 ||
            (first === 169 && second === 254) ||
            (first === 172 && second >= 16 && second <= 31) ||
            (first === 192 && second === 168);
    }
    if (net.isIP(host) === 6) {
        if (host.startsWith('::ffff:')) return isPrivateCallbackHost(host.slice(7));
        return host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:');
    }
    return false;
}

function getMpesaConfig(env = process.env) {
    const environment = env.MPESA_ENV;
    if (!['production', 'sandbox'].includes(environment)) {
        throw new Error('M-Pesa is not configured. Set MPESA_ENV to production or sandbox.');
    }
    const required = ['MPESA_CONSUMER_KEY', 'MPESA_CONSUMER_SECRET', 'MPESA_SHORTCODE', 'MPESA_PASSKEY', 'MPESA_CALLBACK_URL'];
    if (required.some((key) => !env[key]?.trim())) {
        throw new Error('M-Pesa is not configured. Add the Daraja credentials and public callback URL to the server environment.');
    }
    let callback;
    try {
        callback = new URL(env.MPESA_CALLBACK_URL);
    } catch {
        throw new Error('MPESA_CALLBACK_URL must be a public HTTPS URL.');
    }
    if (callback.protocol !== 'https:' || callback.username || callback.password || isPrivateCallbackHost(callback.hostname)) {
        throw new Error('MPESA_CALLBACK_URL must be a public HTTPS URL.');
    }
    const shortcodeType = (env.MPESA_SHORTCODE_TYPE || 'till').toLowerCase();
    if (!['paybill', 'till'].includes(shortcodeType)) {
        throw new Error('MPESA_SHORTCODE_TYPE must be paybill or till.');
    }
    return {
        baseUrl: environment === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke',
        callbackUrl: callback.toString(),
        consumerKey: env.MPESA_CONSUMER_KEY.trim(),
        consumerSecret: env.MPESA_CONSUMER_SECRET.trim(),
        shortcode: env.MPESA_SHORTCODE.trim(),
        passkey: env.MPESA_PASSKEY.trim(),
        shortcodeType,
        transactionType: shortcodeType === 'till' ? 'CustomerBuyGoodsOnline' : 'CustomerPayBillOnline',
    };
}

function normalizeKenyanPhone(value) {
    const digits = String(value || '').replace(/\D/g, '');
    const phone = digits.startsWith('0') ? `254${digits.slice(1)}` : digits;
    if (!/^254(?:7|1)\d{8}$/.test(phone)) {
        throw new Error('Enter a valid Kenyan mobile number.');
    }
    return phone;
}

function calculateMpesaAmount(totalMinor) {
    const amountKes = Math.round(totalMinor / 100);
    if (!Number.isSafeInteger(amountKes) || amountKes < 1) {
        throw Object.assign(new Error('M-Pesa payments must be at least KES 1.'), { statusCode: 400 });
    }
    const chargedMinor = amountKes * 100;
    return { amountKes, chargedMinor, roundingMinor: chargedMinor - totalMinor };
}

function interpretStkCallback(callback, expectedPayment) {
    if (expectedPayment.merchantRequestId &&
        callback.MerchantRequestID !== expectedPayment.merchantRequestId) {
        return {
            status: 'REVIEW',
            resultCode: null,
            resultDescription: 'M-Pesa callback merchant reference did not match the pending payment.',
        };
    }
    const hasResultCode = callback.ResultCode !== undefined &&
        callback.ResultCode !== null &&
        String(callback.ResultCode).trim() !== '';
    const resultCode = hasResultCode ? Number(callback.ResultCode) : NaN;
    if (!Number.isSafeInteger(resultCode)) {
        return { status: 'REVIEW', resultCode: null, resultDescription: 'M-Pesa returned an invalid result code.' };
    }
    const resultDescription = typeof callback.ResultDesc === 'string'
        ? callback.ResultDesc.slice(0, 2000)
        : '';
    if (resultCode !== 0) {
        return {
            status: 'FAILED',
            resultCode,
            resultDescription: resultDescription || 'M-Pesa payment failed.',
        };
    }

    const metadataItems = Array.isArray(callback.CallbackMetadata?.Item) ? callback.CallbackMetadata.Item : [];
    const metadata = Object.fromEntries(metadataItems
        .filter((item) => item && typeof item.Name === 'string')
        .map((item) => [item.Name, item.Value]));
    let phoneNumber = '';
    try {
        phoneNumber = normalizeKenyanPhone(metadata.PhoneNumber);
    } catch {
        phoneNumber = '';
    }
    const amountMinor = Number(metadata.Amount) * 100;
    const receipt = typeof metadata.MpesaReceiptNumber === 'string'
        ? metadata.MpesaReceiptNumber.trim()
        : '';
    if (!Number.isSafeInteger(amountMinor) ||
        amountMinor !== Number(expectedPayment.amountMinor) ||
        phoneNumber !== expectedPayment.phoneNumber ||
        !receipt ||
        receipt.length > 50) {
        return {
            status: 'REVIEW',
            resultCode,
            resultDescription: 'M-Pesa callback details did not match the pending payment.',
        };
    }
    return {
        status: 'SUCCESS',
        resultCode,
        receipt,
        resultDescription: resultDescription || 'Payment confirmed.',
    };
}

function getDarajaTimestamp(date = new Date()) {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Nairobi',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    return `${values.year}${values.month}${values.day}${values.hour}${values.minute}${values.second}`;
}

async function initiateStkPush(config, { phoneNumber, amountKes, accountReference }, httpClient = axios, date = new Date()) {
    const timestamp = getDarajaTimestamp(date);
    let accessToken;
    try {
        const tokenResponse = await httpClient.get(
            `${config.baseUrl}/oauth/v1/generate?grant_type=client_credentials`,
            {
                auth: { username: config.consumerKey, password: config.consumerSecret },
                timeout: 10000,
            }
        );
        accessToken = tokenResponse.data.access_token;
    } catch {
        throw Object.assign(new Error('Could not authenticate with Safaricom M-Pesa.'), { code: 'MPESA_AUTH_FAILURE' });
    }
    if (!accessToken) {
        throw Object.assign(new Error('Safaricom M-Pesa did not return an access token.'), { code: 'MPESA_AUTH_FAILURE' });
    }

    const password = Buffer.from(`${config.shortcode}${config.passkey}${timestamp}`).toString('base64');
    let response;
    try {
        response = await httpClient.post(
            `${config.baseUrl}/mpesa/stkpush/v1/processrequest`,
            {
                BusinessShortCode: config.shortcode,
                Password: password,
                Timestamp: timestamp,
                TransactionType: config.transactionType,
                Amount: amountKes,
                PartyA: phoneNumber,
                PartyB: config.shortcode,
                PhoneNumber: phoneNumber,
                CallBackURL: config.callbackUrl,
                AccountReference: String(accountReference).slice(0, 12),
                TransactionDesc: 'POS sale',
            },
            { headers: { Authorization: `Bearer ${accessToken}` }, timeout: 15000 }
        );
    } catch (error) {
        const providerError = error.response?.data;
        if (providerError?.ResponseCode !== undefined && String(providerError.ResponseCode) !== '0') {
            throw Object.assign(
                new Error(providerError.CustomerMessage || providerError.ResponseDescription || 'Safaricom did not accept the M-Pesa prompt.'),
                { code: 'MPESA_REJECTED' }
            );
        }
        throw Object.assign(new Error('Could not confirm whether Safaricom accepted the prompt. Check the payment status before retrying.'), {
            code: 'MPESA_OUTCOME_UNKNOWN',
        });
    }
    const responseData = response?.data || {};
    if (String(responseData.ResponseCode) !== '0' ||
        !responseData.CheckoutRequestID ||
        !responseData.MerchantRequestID) {
        throw Object.assign(
            new Error(responseData.CustomerMessage || responseData.ResponseDescription || 'Safaricom did not accept the M-Pesa prompt.'),
            { code: responseData.ResponseCode === undefined ? 'MPESA_OUTCOME_UNKNOWN' : 'MPESA_REJECTED' }
        );
    }
    return {
        checkoutRequestId: responseData.CheckoutRequestID,
        merchantRequestId: responseData.MerchantRequestID,
        customerMessage: responseData.CustomerMessage || 'M-Pesa prompt sent.',
    };
}

module.exports = {
    calculateMpesaAmount,
    getDarajaTimestamp,
    getMpesaConfig,
    interpretStkCallback,
    initiateStkPush,
    normalizeKenyanPhone,
};
