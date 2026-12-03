-- 003: recipients become organisations with a location, capacity and dietary requirements;
--      donor/recipient coordinates are validated by the database itself.
-- Additive. Existing recipient rows keep every original column; the new columns take safe defaults:
--   capacity 0 and is_verified 0, so a legacy recipient is never matched until an admin verifies it
--   and the organisation fills in its profile.
-- A pre-flight check (003_recipient_profile.preflight.php) refuses to run if any donor already has
-- invalid coordinates, rather than rewriting that data.
-- Requires MariaDB 10.2+.

ALTER TABLE recipients
    ADD COLUMN IF NOT EXISTS organization_name VARCHAR(255) NULL,
    ADD COLUMN IF NOT EXISTS phone VARCHAR(20) NULL,
    ADD COLUMN IF NOT EXISTS address TEXT NULL,
    ADD COLUMN IF NOT EXISTS latitude DECIMAL(10, 8) NULL,
    ADD COLUMN IF NOT EXISTS longitude DECIMAL(11, 8) NULL,
    ADD COLUMN IF NOT EXISTS capacity_meals INT UNSIGNED NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS max_radius_km DECIMAL(5, 1) NOT NULL DEFAULT 15.0,
    ADD COLUMN IF NOT EXISTS diet_requirement VARCHAR(20) NOT NULL DEFAULT 'any',
    ADD COLUMN IF NOT EXISTS requires_nut_free TINYINT(1) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS requires_dairy_free TINYINT(1) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS preferred_category_id INT UNSIGNED NULL,
    ADD COLUMN IF NOT EXISTS is_verified TINYINT(1) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS is_active TINYINT(1) NOT NULL DEFAULT 1;

ALTER TABLE recipients
    ADD FOREIGN KEY IF NOT EXISTS fk_recipients_category (preferred_category_id) REFERENCES food_categories(id) ON DELETE SET NULL,
    ADD CONSTRAINT IF NOT EXISTS chk_recipients_lat CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90)),
    ADD CONSTRAINT IF NOT EXISTS chk_recipients_lng CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180)),
    ADD CONSTRAINT IF NOT EXISTS chk_recipients_location_pair CHECK ((latitude IS NULL) = (longitude IS NULL)),
    ADD CONSTRAINT IF NOT EXISTS chk_recipients_capacity CHECK (capacity_meals <= 1000000),
    ADD CONSTRAINT IF NOT EXISTS chk_recipients_radius CHECK (max_radius_km > 0 AND max_radius_km <= 200),
    ADD CONSTRAINT IF NOT EXISTS chk_recipients_diet CHECK (diet_requirement IN ('any', 'vegetarian', 'vegan'));

ALTER TABLE donors
    ADD CONSTRAINT IF NOT EXISTS chk_donors_lat CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90)),
    ADD CONSTRAINT IF NOT EXISTS chk_donors_lng CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180)),
    ADD CONSTRAINT IF NOT EXISTS chk_donors_location_pair CHECK ((latitude IS NULL) = (longitude IS NULL));

-- Used later to discard far-away candidates with a bounding box before computing exact distances.
CREATE INDEX IF NOT EXISTS idx_recipients_location ON recipients (latitude, longitude);
CREATE INDEX IF NOT EXISTS idx_recipients_active ON recipients (is_active, is_verified);
CREATE INDEX IF NOT EXISTS idx_donors_location ON donors (latitude, longitude);
