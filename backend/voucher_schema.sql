<<<<<<< HEAD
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
=======
USE pos_inventory;

-- ---------- Financial aid vouchers (Sprint 4) ----------
-- Stories:
--   * As a student, I can pay with a financial aid voucher.
--   * As a student, I can split payment between a voucher and cash or card.
--   * As a staff member, I can approve a voucher payment.

-- One row per voucher. The balance goes down as it is used and never below 0.
CREATE TABLE IF NOT EXISTS financial_aid_vouchers (
    voucher_id   VARCHAR(50)    PRIMARY KEY,
    student_id   VARCHAR(50)    NOT NULL,
    student_name VARCHAR(100)   NOT NULL,
    balance      DECIMAL(10, 2) NOT NULL,
    created_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CHECK (balance >= 0)
);

-- One row per approved voucher sale, saved with the approving staff member's ID.
CREATE TABLE IF NOT EXISTS voucher_approvals (
    approval_id    INT AUTO_INCREMENT PRIMARY KEY,
    sale_id        VARCHAR(64)    NOT NULL,
    voucher_id     VARCHAR(50)    NOT NULL,
    staff_id       VARCHAR(50)    NOT NULL,
    voucher_amount DECIMAL(10, 2) NOT NULL,
    approved_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (voucher_id) REFERENCES financial_aid_vouchers(voucher_id)
);

-- Demo voucher, matching the example in the story description.
INSERT IGNORE INTO financial_aid_vouchers (voucher_id, student_id, student_name, balance) VALUES
('V-1001', 'S-1001', 'Alex Morgan', 250.00);
>>>>>>> 5feb5e0acd86dab566230746bfef81b96f8082cb
