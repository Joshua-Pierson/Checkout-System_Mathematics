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
