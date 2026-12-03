-- 002: structured donation data (numeric quantity + unit, category, diet type, food-safety times).
-- Additive only. Existing columns (free-text quantity, dietary booleans) are kept and keep working.
-- Existing rows get NULL for the new columns, except diet_type, which is derived from the donor's own checkboxes.
-- Quantities are NOT parsed out of the old free text: "Serves 10-15 people" is not a reliable number.
-- Requires MariaDB 10.2+ (ADD COLUMN IF NOT EXISTS, CHECK constraints).

CREATE TABLE IF NOT EXISTS food_categories (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(60) NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    UNIQUE KEY uq_food_categories_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO food_categories (id, name) VALUES
    (1, 'Cooked meals'),
    (2, 'Bakery and bread'),
    (3, 'Fruits and vegetables'),
    (4, 'Packaged food'),
    (5, 'Dairy'),
    (6, 'Beverages'),
    (7, 'Other');

ALTER TABLE donations
    ADD COLUMN IF NOT EXISTS food_category_id INT UNSIGNED NULL,
    ADD COLUMN IF NOT EXISTS quantity_value DECIMAL(10, 2) NULL,
    ADD COLUMN IF NOT EXISTS quantity_unit VARCHAR(20) NULL,
    ADD COLUMN IF NOT EXISTS diet_type VARCHAR(20) NULL,
    ADD COLUMN IF NOT EXISTS prepared_at DATETIME NULL,
    ADD COLUMN IF NOT EXISTS expires_at DATETIME NULL,
    ADD COLUMN IF NOT EXISTS storage_condition VARCHAR(20) NULL;

ALTER TABLE donations
    ADD FOREIGN KEY IF NOT EXISTS fk_donations_category (food_category_id) REFERENCES food_categories(id) ON DELETE SET NULL,
    ADD CONSTRAINT IF NOT EXISTS chk_donations_quantity_positive CHECK (quantity_value IS NULL OR (quantity_value > 0 AND quantity_value <= 100000)),
    ADD CONSTRAINT IF NOT EXISTS chk_donations_quantity_unit CHECK (quantity_unit IS NULL OR quantity_unit IN ('meals', 'kg', 'items', 'litres')),
    ADD CONSTRAINT IF NOT EXISTS chk_donations_quantity_pair CHECK ((quantity_value IS NULL) = (quantity_unit IS NULL)),
    ADD CONSTRAINT IF NOT EXISTS chk_donations_diet_type CHECK (diet_type IS NULL OR diet_type IN ('vegan', 'vegetarian', 'non_vegetarian', 'mixed')),
    ADD CONSTRAINT IF NOT EXISTS chk_donations_storage CHECK (storage_condition IS NULL OR storage_condition IN ('room_temp', 'refrigerated', 'frozen', 'hot')),
    ADD CONSTRAINT IF NOT EXISTS chk_donations_prepared_before_expiry CHECK (prepared_at IS NULL OR expires_at IS NULL OR expires_at > prepared_at);

-- Derive diet_type from the donor's existing checkboxes (only where it is not set yet, so re-running is safe).
-- vegan -> vegan; vegetarian -> vegetarian; non-veg only -> non_vegetarian; non-veg together with veg -> mixed.
-- Rows with no dietary box ticked stay NULL ("unknown"): we do not guess.
UPDATE donations SET diet_type = CASE
        WHEN is_Non_Veg = 1 AND (is_vegetarian = 1 OR is_vegan = 1) THEN 'mixed'
        WHEN is_Non_Veg = 1 THEN 'non_vegetarian'
        WHEN is_vegan = 1 THEN 'vegan'
        WHEN is_vegetarian = 1 THEN 'vegetarian'
        ELSE NULL
    END
    WHERE diet_type IS NULL;

CREATE INDEX IF NOT EXISTS idx_donations_status_expires ON donations (status, expires_at);
