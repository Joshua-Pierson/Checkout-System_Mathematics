CREATE DATABASE IF NOT EXISTS pos_inventory;
USE pos_inventory;

-- The balance starts unknown until a manager counts the drawer.
CREATE TABLE IF NOT EXISTS cash_drawer (
    drawer_id TINYINT PRIMARY KEY,
    balance_cents BIGINT,
    threshold_cents BIGINT NOT NULL,
    version BIGINT NOT NULL DEFAULT 0
) ENGINE=InnoDB;

INSERT INTO cash_drawer (drawer_id, threshold_cents)
VALUES (1, 2500)
ON DUPLICATE KEY UPDATE drawer_id = 1;

CREATE TABLE IF NOT EXISTS inventory (
    item_id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    unit_price DECIMAL(10, 2) NOT NULL,
    category VARCHAR(100) NOT NULL,
    stock_quantity INT DEFAULT 0,
    tax_rate DECIMAL(5, 4) NOT NULL,
    tax_exempt BOOLEAN NOT NULL DEFAULT FALSE,  -- TRUE = this item is never taxed
    sale_discount_type ENUM('percent', 'dollar') NULL,
    sale_discount_value DECIMAL(10, 2) NULL,
    last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- ---------- Apparel sizes and colors (Hien) ----------
-- One row per size + color of an apparel item, each with its own stock.
CREATE TABLE IF NOT EXISTS apparel_variants (
    variant_id     INT AUTO_INCREMENT PRIMARY KEY,
    item_id        INT          NOT NULL,
    size           VARCHAR(10)  NOT NULL,     -- XS, S, M, L, XL, XXL
    color          VARCHAR(30)  NOT NULL,
    stock_quantity INT          NOT NULL DEFAULT 0,
    UNIQUE KEY uq_item_size_color (item_id, size, color),
    FOREIGN KEY (item_id) REFERENCES inventory(item_id) ON DELETE CASCADE
);

-- ---------- Sales, receipts, tax-exempt (Henry) ----------
-- Same tables as sales_schema.sql + tax_card_schema.sql, so a fresh Docker
-- database has everything. Keep them in sync if you change one.

-- One row per completed (paid) sale.
CREATE TABLE IF NOT EXISTS sales (
    sale_id        INT AUTO_INCREMENT PRIMARY KEY,
    payment_method VARCHAR(10)    NOT NULL,          -- 'cash' or 'card'
    subtotal       DECIMAL(10, 2) NOT NULL,
    tax            DECIMAL(10, 2) NOT NULL,
    total          DECIMAL(10, 2) NOT NULL,
    amount_paid    DECIMAL(10, 2) NOT NULL,
    change_due     DECIMAL(10, 2) NOT NULL DEFAULT 0,
    card_last4     CHAR(4) NULL,                     -- never the full card number
    created_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- One row per item line in a sale (the itemized receipt).
-- Name and price are copied so old receipts stay correct if a price changes.
CREATE TABLE IF NOT EXISTS sale_items (
    sale_item_id INT AUTO_INCREMENT PRIMARY KEY,
    sale_id      INT            NOT NULL,
    item_id      INT            NOT NULL,
    name         VARCHAR(255)   NOT NULL,
    unit_price   DECIMAL(10, 2) NOT NULL,
    quantity     INT            NOT NULL,
    tax_rate     DECIMAL(5, 4)  NOT NULL,
    line_total   DECIMAL(10, 2) NOT NULL,
    FOREIGN KEY (sale_id) REFERENCES sales(sale_id)
);

-- Category-level exemption: every item in a listed category is not taxed.
CREATE TABLE IF NOT EXISTS tax_exempt_categories (
    category   VARCHAR(100) PRIMARY KEY,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Financial aid voucher balances and payment records
CREATE TABLE IF NOT EXISTS financial_aid_vouchers (
    voucher_id BIGINT AUTO_INCREMENT PRIMARY KEY,
    code_hash CHAR(64) NOT NULL UNIQUE,
    student_id VARCHAR(50) NOT NULL,
    student_name VARCHAR(100) NOT NULL,
    balance DECIMAL(10,2) NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS voucher_payments (
    request_id CHAR(36) PRIMARY KEY,
    request_hash CHAR(64) NOT NULL,
    transaction_id CHAR(36) NOT NULL UNIQUE,
    voucher_id BIGINT NOT NULL,
    sale_id INT NOT NULL,
    amount DECIMAL(10,2) NOT NULL,
    remaining_balance DECIMAL(10,2) NOT NULL,
    response_json JSON NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (voucher_id) REFERENCES financial_aid_vouchers(voucher_id),
    FOREIGN KEY (sale_id) REFERENCES sales(sale_id)
);

-- Staff approval of voucher payments (story: "As a staff member, I can approve
-- a voucher payment"). One row per finished voucher sale, saved with the ID of
-- the logged-in staff member who approved it.
CREATE TABLE IF NOT EXISTS voucher_approvals (
    approval_id    INT AUTO_INCREMENT PRIMARY KEY,
    transaction_id CHAR(36)      NOT NULL UNIQUE,
    voucher_id     BIGINT        NOT NULL,
    staff_id       VARCHAR(50)   NOT NULL,
    voucher_amount DECIMAL(10,2) NOT NULL,
    approved_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (voucher_id) REFERENCES financial_aid_vouchers(voucher_id)
);
