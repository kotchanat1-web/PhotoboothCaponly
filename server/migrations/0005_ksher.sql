-- DEC-052: a second payment provider (Ksher). Every row made before this is an Omise charge.
ALTER TABLE charges ADD COLUMN provider TEXT NOT NULL DEFAULT 'omise';
-- the provider's own order number when it is not Omise (Ksher ksher_order_no)
ALTER TABLE charges ADD COLUMN provider_ref TEXT;
