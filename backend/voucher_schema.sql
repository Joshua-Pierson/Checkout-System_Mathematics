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
