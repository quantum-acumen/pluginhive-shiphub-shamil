-- 1. Auth Users (Root parent table)
CREATE TABLE IF NOT EXISTS auth_users (
    user_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role VARCHAR(20) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_auth_users_email
        CHECK (email ~* '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'),
    CONSTRAINT chk_auth_users_role
        CHECK (role IN ('ADMIN', 'SELLER'))
);

-- 2. Admin Profiles
CREATE TABLE IF NOT EXISTS admin_profiles (
    admin_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL UNIQUE,
    CONSTRAINT fk_admin_auth_user
        FOREIGN KEY (user_id)
        REFERENCES auth_users(user_id)
        ON DELETE CASCADE
);

-- 3. Sellers
CREATE TABLE IF NOT EXISTS sellers (
    seller_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL UNIQUE,
    name VARCHAR(100) NOT NULL,
    CONSTRAINT fk_sellers_auth_user
        FOREIGN KEY (user_id)
        REFERENCES auth_users(user_id)
        ON DELETE CASCADE
);

-- Safe idempotent backfill if upgrading an existing sellers table with an email column
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'sellers' AND column_name = 'email'
    ) THEN
        ALTER TABLE sellers ADD COLUMN IF NOT EXISTS user_id INTEGER;

        WITH created_users AS (
            INSERT INTO auth_users (email, password_hash, role)
            SELECT
                LOWER(TRIM(s.email)),
                'scrypt$16384$8$1$hInLlZ8el1Os0sHuerUkaQ$1kcBhLdfb8DKgpEh_BaLNv_7rObSmN_8j1zCQ0TMYu5Gnv5hDxsGsjrjgR4JvHj6Zae_KkwDFNbZ-_FqE1riNg',
                'SELLER'
            FROM sellers s
            WHERE s.user_id IS NULL
            ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
            RETURNING user_id, email
        )
        UPDATE sellers s
        SET user_id = cu.user_id
        FROM created_users cu
        WHERE LOWER(TRIM(s.email)) = LOWER(TRIM(cu.email))
          AND s.user_id IS NULL;

        IF EXISTS (SELECT 1 FROM sellers WHERE user_id IS NULL) THEN
            RAISE EXCEPTION 'Migration aborted: one or more sellers could not be linked to auth_users.';
        END IF;

        ALTER TABLE sellers ALTER COLUMN user_id SET NOT NULL;
        ALTER TABLE sellers DROP CONSTRAINT IF EXISTS uq_sellers_user_id;
        ALTER TABLE sellers ADD CONSTRAINT uq_sellers_user_id UNIQUE (user_id);
        ALTER TABLE sellers DROP CONSTRAINT IF EXISTS fk_sellers_auth_user;
        ALTER TABLE sellers ADD CONSTRAINT fk_sellers_auth_user
            FOREIGN KEY (user_id) REFERENCES auth_users(user_id) ON DELETE CASCADE;
        ALTER TABLE sellers DROP CONSTRAINT IF EXISTS chk_email;
        ALTER TABLE sellers DROP COLUMN IF EXISTS email;
    END IF;
END $$;

-- 4. Refresh Sessions
CREATE TABLE IF NOT EXISTS refresh_sessions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    family_id VARCHAR(64) NOT NULL,
    user_id INTEGER NOT NULL REFERENCES auth_users(user_id) ON DELETE CASCADE,
    token_hash CHAR(64) NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_refresh_sessions_family ON refresh_sessions (family_id);
CREATE INDEX IF NOT EXISTS idx_refresh_sessions_user ON refresh_sessions (user_id);

-- 5. Pickup Addresses (Depends on sellers)
CREATE TABLE IF NOT EXISTS pickup_addresses (
    address_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    seller_id INTEGER NOT NULL,
    pickup_label VARCHAR(50) NOT NULL,
    address TEXT NOT NULL,
    city VARCHAR(100) NOT NULL,
    pincode VARCHAR(6) NOT NULL,
    CONSTRAINT fk_pickup_seller
        FOREIGN KEY (seller_id)
        REFERENCES sellers(seller_id)
        ON DELETE CASCADE,
    CONSTRAINT chk_pincode
        CHECK (pincode ~ '^[0-9]{6}$'),
    CONSTRAINT uq_seller_pickup_label_city
        UNIQUE (seller_id, pickup_label, city)
);

-- 6. Items (Depends on sellers and pickup_addresses)
CREATE TABLE IF NOT EXISTS items (
    item_id VARCHAR(40) PRIMARY KEY,
    seller_id INTEGER REFERENCES sellers(seller_id),
    seller_name VARCHAR(100),
    pickup_address_id INTEGER REFERENCES pickup_addresses(address_id),
    name VARCHAR(100),
    type VARCHAR(60)
);

-- 7. Carriers & Seed Data
CREATE TABLE IF NOT EXISTS carriers (
    carrier_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code VARCHAR(50) NOT NULL UNIQUE,
    name VARCHAR(100) NOT NULL,
    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO carriers (code, name)
VALUES
    ('MOCK_EXPRESS', 'Mock Express'),
    ('SWIFT_POST', 'Swift Post')
ON CONFLICT (code) DO NOTHING;
