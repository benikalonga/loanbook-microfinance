-- Microfinance loan portfolio. Borrowers are opaque client codes with placeholder labels.

CREATE TABLE IF NOT EXISTS loan_products (
  code VARCHAR(32) NOT NULL PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  interest_method ENUM('FLAT', 'DECLINING') NOT NULL,
  annual_rate_bps INT NOT NULL,
  term_count SMALLINT NOT NULL,
  frequency ENUM('WEEKLY', 'BIWEEKLY', 'MONTHLY') NOT NULL,
  min_principal BIGINT NOT NULL,
  max_principal BIGINT NOT NULL,
  upfront_fee_bps INT NOT NULL DEFAULT 0,
  penalty_daily_bps INT NOT NULL DEFAULT 0,
  grace_days SMALLINT NOT NULL DEFAULT 0,
  currency CHAR(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS clients (
  id CHAR(36) NOT NULL PRIMARY KEY,
  client_code VARCHAR(32) NOT NULL,
  group_code VARCHAR(32) NOT NULL,
  label VARCHAR(64) NOT NULL,
  officer_code VARCHAR(32) NOT NULL,
  registered_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_client_code (client_code),
  KEY idx_client_officer (officer_code, group_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS loans (
  id CHAR(36) NOT NULL PRIMARY KEY,
  loan_no VARCHAR(20) NOT NULL,
  client_id CHAR(36) NOT NULL,
  product_code VARCHAR(32) NOT NULL,
  officer_code VARCHAR(32) NOT NULL,
  principal BIGINT NOT NULL,
  upfront_fee BIGINT NOT NULL DEFAULT 0,
  currency CHAR(3) NOT NULL,
  purpose VARCHAR(200) NOT NULL,
  loan_status ENUM('APPLIED', 'APPROVED', 'REJECTED', 'ACTIVE', 'CLOSED', 'WRITTEN_OFF') NOT NULL DEFAULT 'APPLIED',
  applied_by VARCHAR(64) NOT NULL,
  decided_by VARCHAR(64) NULL,
  decision_note VARCHAR(200) NULL,
  disbursed_on DATE NULL,
  closed_on DATE NULL,
  UNIQUE KEY uq_loan_no (loan_no),
  KEY idx_loan_officer (officer_code, loan_status),
  CONSTRAINT fk_loan_client FOREIGN KEY (client_id) REFERENCES clients (id),
  CONSTRAINT fk_loan_product FOREIGN KEY (product_code) REFERENCES loan_products (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS installments (
  loan_id CHAR(36) NOT NULL,
  n SMALLINT UNSIGNED NOT NULL,
  due_date DATE NOT NULL,
  principal BIGINT NOT NULL,
  interest BIGINT NOT NULL,
  principal_paid BIGINT NOT NULL DEFAULT 0,
  interest_paid BIGINT NOT NULL DEFAULT 0,
  penalty_due BIGINT NOT NULL DEFAULT 0,
  penalty_paid BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (loan_id, n),
  KEY idx_installment_due (due_date),
  CONSTRAINT fk_installment_loan FOREIGN KEY (loan_id) REFERENCES loans (id),
  CONSTRAINT chk_installment_paid CHECK (principal_paid <= principal AND interest_paid <= interest AND penalty_paid <= penalty_due)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS repayments (
  id CHAR(36) NOT NULL PRIMARY KEY,
  loan_id CHAR(36) NOT NULL,
  amount BIGINT NOT NULL,
  receipt_no VARCHAR(24) NOT NULL,
  allocations JSON NOT NULL,
  collected_at DATETIME(3) NOT NULL,
  collected_by VARCHAR(64) NOT NULL,
  device_id VARCHAR(64) NOT NULL,
  UNIQUE KEY uq_receipt_no (receipt_no),
  CONSTRAINT fk_repayment_loan FOREIGN KEY (loan_id) REFERENCES loans (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
