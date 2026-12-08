-- CREATE TABLE  IF NOT EXISTS sellers (
--     seller_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
--     name VARCHAR(100) NOT NULL,
--     email VARCHAR(100) NOT NULL UNIQUE

--     CONSTRAINT chk_email
--         CHECK (email ~* '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$')

-- );

CREATE TABLE IF NOT EXISTS sellers (
    seller_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    user_id INTEGER NOT NULL UNIQUE,

    name VARCHAR(100) NOT NULL,

    CONSTRAINT fk_sellers_auth_user
        FOREIGN KEY (user_id)
        REFERENCES auth_users(user_id)
        ON DELETE CASCADE
);