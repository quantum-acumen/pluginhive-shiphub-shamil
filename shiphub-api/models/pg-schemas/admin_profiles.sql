CREATE TABLE IF NOT EXISTS admin_profiles (
    admin_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    user_id INTEGER NOT NULL UNIQUE,

    CONSTRAINT fk_admin_auth_user
        FOREIGN KEY (user_id)
        REFERENCES auth_users(user_id)
        ON DELETE CASCADE
);


-- CREATE TABLE IF NOT EXISTS admin_categories (
--     admin_id INTEGER NOT NULL,
--     category_id INTEGER NOT NULL,

--     PRIMARY KEY (admin_id, category_id),

--     FOREIGN KEY (admin_id)
--         REFERENCES admin_profiles(admin_id)
--         ON DELETE CASCADE
-- );