-- DEC-034: what Omise kept and what reaches the bank, per paid charge (satang, from the Omise charge object)
ALTER TABLE charges ADD COLUMN fee_satang INTEGER;
ALTER TABLE charges ADD COLUMN fee_vat_satang INTEGER;
ALTER TABLE charges ADD COLUMN net_satang INTEGER;
CREATE INDEX charges_paid ON charges (status, paid_at);
