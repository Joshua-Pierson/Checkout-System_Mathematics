USE pos_inventory;

ALTER TABLE inventory
    ADD COLUMN sale_discount_type ENUM('percent', 'dollar') NULL,
    ADD COLUMN sale_discount_value DECIMAL(10, 2) NULL;
