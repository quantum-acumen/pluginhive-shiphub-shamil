BEGIN;

-- 1. Add user_id as nullable first so existing seller rows don't fail
ALTER TABLE sellers
    ADD COLUMN IF NOT EXISTS user_id INTEGER;

-- 2. For every existing seller without a user_id, create an auth_users row
--    with a valid scrypt hash for default password: "ChangeMe123456!"
--    (Matches your Node.js scrypt$16384$8$1$salt$hash format)
WITH created_users AS (
    INSERT INTO auth_users (email, password_hash, role)
    SELECT
        LOWER(TRIM(s.email)),
        'scrypt$16384$8$1$hInLlZ8el1Os0sHuerUkaQ$1kcBhLdfb8DKgpEh_BaLNv_7rObSmN_8j1zCQ0TMYu5Gnv5hDxsGsjrjgR4JvHj6Zae_KkwDFNbZ-_FqE1riNg',
        'SELLER'
    FROM sellers s
    WHERE s.user_id IS NULL
    ON CONFLICT (email) DO UPDATE
        SET email = EXCLUDED.email
    RETURNING user_id, email
)
UPDATE sellers s
SET user_id = cu.user_id
FROM created_users cu
WHERE LOWER(TRIM(s.email)) = LOWER(TRIM(cu.email))
  AND s.user_id IS NULL;

-- 3. Safety check: Abort transaction if any seller still has user_id IS NULL
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM sellers WHERE user_id IS NULL) THEN
        RAISE EXCEPTION 'Migration aborted: one or more sellers could not be linked to auth_users.';
    END IF;
END $$;

-- 4. Apply NOT NULL, UNIQUE, and Foreign Key constraints
ALTER TABLE sellers
    ALTER COLUMN user_id SET NOT NULL;

ALTER TABLE sellers
    DROP CONSTRAINT IF EXISTS uq_sellers_user_id,
    ADD CONSTRAINT uq_sellers_user_id UNIQUE (user_id);

ALTER TABLE sellers
    DROP CONSTRAINT IF EXISTS fk_sellers_auth_user,
    ADD CONSTRAINT fk_sellers_auth_user
        FOREIGN KEY (user_id)
        REFERENCES auth_users(user_id)
        ON DELETE CASCADE;

-- 5. Drop the old email constraint and column from sellers
ALTER TABLE sellers
    DROP CONSTRAINT IF EXISTS chk_email;

ALTER TABLE sellers
    DROP COLUMN IF EXISTS email;

COMMIT;
