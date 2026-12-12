-- Create database
CREATE DATABASE IF NOT EXISTS smart_pos;
USE smart_pos;

-- 1. Accounts table
CREATE TABLE accounts (
    id CHAR(36) PRIMARY KEY,
    code VARCHAR(50) NOT NULL UNIQUE,
    name VARCHAR(100) NOT NULL,
    type ENUM('ASSET','LIABILITY','EQUITY','REVENUE','EXPENSE') NOT NULL,
    currency CHAR(3) NOT NULL DEFAULT 'KES',
    merchant_id CHAR(36) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 2. Journal Entries (The transaction header)
CREATE TABLE journal_entries (
    id CHAR(36) PRIMARY KEY,
    idempotency_key VARCHAR(255) NOT NULL UNIQUE,
    event_type VARCHAR(50) NOT NULL,
    reference_id VARCHAR(255) NULL,
    description TEXT,
    occurred_at TIMESTAMP NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    created_by VARCHAR(100) NOT NULL
);

-- 3. Journal Lines (The debit/credit rows)
CREATE TABLE journal_lines (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    entry_id CHAR(36) NOT NULL,
    account_id CHAR(36) NOT NULL,
    direction ENUM('D','C') NOT NULL,
    amount_minor BIGINT NOT NULL, -- Store as integer minor units (cents) to avoid float issues
    currency CHAR(3) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (entry_id) REFERENCES journal_entries(id),
    FOREIGN KEY (account_id) REFERENCES accounts(id)
);

-- 4. M-Pesa STK Requests (Tracking the payment gateway state)
CREATE TABLE IF NOT EXISTS stk_requests (
    id CHAR(36) PRIMARY KEY,
    checkout_request_id VARCHAR(100) UNIQUE NULL,
    merchant_request_id VARCHAR(100),
    order_id VARCHAR(255) NOT NULL,
    amount_minor BIGINT NOT NULL,
    phone_number VARCHAR(20),
    status ENUM('PENDING','SUCCESS','FAILED','AMOUNT_MISMATCH') DEFAULT 'PENDING',
    mpesa_receipt VARCHAR(50) NULL,
    result_code INT NULL,
    result_desc TEXT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    completed_at TIMESTAMP NULL
);

-- 5. Outbox table (For reliable event publishing)
CREATE TABLE outbox (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    topic VARCHAR(100) NOT NULL,
    payload JSON NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    processed_at TIMESTAMP NULL,
    INDEX idx_processed (processed_at)
);

-- Insert standard accounts (Example)
INSERT INTO accounts (id, code, name, type, currency) VALUES
(UUID(), 'MERCH_RECEIVABLE', 'Merchant Receivable', 'ASSET', 'KES'),
(UUID(), 'PSP_CLEARING', 'PSP Clearing Account', 'ASSET', 'KES'),
(UUID(), 'PLATFORM_FEE', 'Platform Fee Revenue', 'REVENUE', 'KES'),
(UUID(), 'MPESA_CLEARING', 'M-Pesa Clearing', 'ASSET', 'KES');

-- Admin and staff authentication
CREATE TABLE IF NOT EXISTS auth_users (
    id CHAR(36) PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(254) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    role ENUM('ADMIN','SUPERVISOR','CASHIER') NOT NULL DEFAULT 'CASHIER',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash CHAR(64) PRIMARY KEY,
    user_id CHAR(36) NOT NULL,
    expires_at DATETIME NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_auth_sessions_expiry (expires_at),
    CONSTRAINT fk_auth_sessions_user FOREIGN KEY (user_id) REFERENCES auth_users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS auth_user_permissions (
    user_id CHAR(36) NOT NULL,
    section ENUM('INVENTORY','TRANSACTIONS') NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, section),
    CONSTRAINT fk_auth_user_permissions_user FOREIGN KEY (user_id) REFERENCES auth_users(id) ON DELETE CASCADE
);

-- Point-of-sale catalog and persistent transactions
CREATE TABLE IF NOT EXISTS pos_products (
    id CHAR(36) PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    detail VARCHAR(100) NOT NULL DEFAULT '',
    sku VARCHAR(50) NOT NULL UNIQUE,
    category VARCHAR(50) NOT NULL,
    price_kes DECIMAL(10,2) NOT NULL,
    stock INT NOT NULL DEFAULT 0,
    sold_today INT NOT NULL DEFAULT 0,
    emoji VARCHAR(16) NOT NULL DEFAULT '📦',
    tone VARCHAR(30) NOT NULL DEFAULT 'blue',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS pos_orders (
    id CHAR(36) PRIMARY KEY,
    receipt_number INT NOT NULL AUTO_INCREMENT UNIQUE,
    idempotency_key CHAR(36) NULL,
    customer_name VARCHAR(100) NOT NULL DEFAULT 'Walk-in customer',
    subtotal_minor INT NOT NULL,
    tax_minor INT NOT NULL,
    total_minor INT NOT NULL,
    rounding_minor INT NOT NULL DEFAULT 0,
    payment_method ENUM('MPESA','CASH','CARD') NOT NULL,
    cash_tendered_minor INT NULL,
    change_minor INT NULL,
    status ENUM('PENDING','PAYMENT_REVIEW','COMPLETED','REFUNDED','FAILED') NOT NULL DEFAULT 'COMPLETED',
    mpesa_receipt VARCHAR(50) NULL,
    phone_number VARCHAR(20) NULL,
    created_by CHAR(36) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_pos_orders_idempotency_key (idempotency_key),
    INDEX idx_pos_orders_created_at (created_at),
    CONSTRAINT fk_pos_orders_user FOREIGN KEY (created_by) REFERENCES auth_users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS pos_order_items (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    order_id CHAR(36) NOT NULL,
    product_id CHAR(36) NULL,
    product_name VARCHAR(100) NOT NULL,
    quantity INT NOT NULL,
    unit_price_minor INT NOT NULL,
    line_total_minor INT NOT NULL,
    CONSTRAINT fk_pos_order_items_order FOREIGN KEY (order_id) REFERENCES pos_orders(id) ON DELETE CASCADE,
    CONSTRAINT fk_pos_order_items_product FOREIGN KEY (product_id) REFERENCES pos_products(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS pos_settings (
    setting_key VARCHAR(50) PRIMARY KEY,
    setting_value JSON NOT NULL
);

INSERT INTO pos_settings (setting_key, setting_value) VALUES
('store', JSON_OBJECT('name', 'Smart Supermarket', 'email', 'admin@smartsupermarket.co.ke', 'phone', '+254 712 345 678', 'address', 'Nairobi, Kenya'))
ON DUPLICATE KEY UPDATE setting_key = setting_key;

INSERT IGNORE INTO pos_products (id, name, detail, sku, category, price_kes, stock, sold_today, emoji, tone) VALUES
(UUID(), 'Fresh Milk', '500 ml', 'DAI-001', 'Dairy', 65, 48, 12, '🥛', 'blue'),
(UUID(), 'Brown Bread', '400 g', 'BAK-014', 'Bakery', 70, 32, 8, '🍞', 'amber'),
(UUID(), 'Free Range Eggs', 'Tray of 6', 'DAI-008', 'Dairy', 210, 15, 6, '🥚', 'cream'),
(UUID(), 'Red Apples', '1 kg', 'FRT-022', 'Fruits', 180, 8, 14, '🍎', 'red'),
(UUID(), 'Orange Juice', '1 litre', 'DRV-031', 'Drinks', 145, 27, 9, '🍊', 'orange'),
(UUID(), 'Bananas', '1 bunch', 'FRT-019', 'Fruits', 120, 42, 18, '🍌', 'yellow'),
(UUID(), 'Greek Yogurt', '500 g', 'DAI-012', 'Dairy', 190, 5, 11, '🥣', 'pink'),
(UUID(), 'Mineral Water', '500 ml', 'DRV-004', 'Drinks', 45, 64, 21, '💧', 'cyan'),
(UUID(), 'Tomatoes', '1 kg', 'VEG-009', 'Vegetables', 160, 35, 7, '🍅', 'tomato');