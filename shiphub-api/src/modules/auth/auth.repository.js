import { postgresPool } from "../../core/config/postgres.js";

// Find an active user by email
export async function findAuthUserByEmail(email) {
  const result = await postgresPool.query(
    `SELECT
        auth_user.user_id AS "userId",
        auth_user.email,
        auth_user.password_hash AS "passwordHash",
        auth_user.role,
        auth_user.is_active AS "isActive",
        seller.seller_id AS "sellerId",
        seller.name AS "sellerName",
        admin.admin_id AS "adminId"
     FROM auth_users AS auth_user
     LEFT JOIN sellers AS seller
        ON seller.user_id = auth_user.user_id
     LEFT JOIN admin_profiles AS admin
        ON admin.user_id = auth_user.user_id
     WHERE LOWER(auth_user.email) = LOWER($1)
       AND auth_user.is_active = TRUE`,
    [email],
  );

  const row = result.rows[0];
  if (!row) return null;

  return {
    ...row,
    userId: Number(row.userId),
    sellerId: row.sellerId === null ? null : Number(row.sellerId),
    adminId: row.adminId === null ? null : Number(row.adminId),
  };
}


// Create a refresh session
export async function createRefreshSession({
  familyId,
  userId,
  tokenHash,
  expiresAt,
}) {
  await postgresPool.query(
    `INSERT INTO refresh_sessions
       (family_id, user_id, token_hash, expires_at)
     VALUES ($1, $2, $3, $4)`,
    [familyId, userId, tokenHash, expiresAt],
  );
}


// Rotate refresh token
export async function rotateRefreshSession({
  oldTokenHash,
  newTokenHash,
  expiresAt,
}) {
  const client = await postgresPool.connect();

  try {
    await client.query('BEGIN');

    const result = await client.query(
      `SELECT
          session.id,
          session.family_id AS "familyId",
          session.user_id AS "userId",
          session.expires_at AS "expiresAt",
          session.used_at AS "usedAt",
          session.revoked_at AS "revokedAt",

          auth_user.email,
          auth_user.role AS role,
          auth_user.is_active AS "isActive",
          auth_user.password_hash AS "passwordHash",

          seller.seller_id AS "sellerId",
          seller.name AS "sellerName",

          admin.admin_id AS "adminId"

       FROM refresh_sessions AS session

       INNER JOIN auth_users AS auth_user
          ON auth_user.user_id = session.user_id

       LEFT JOIN sellers AS seller
          ON seller.user_id = auth_user.user_id

       LEFT JOIN admin_profiles AS admin
          ON admin.user_id = auth_user.user_id

       WHERE session.token_hash = $1

       FOR UPDATE OF session`,
      [oldTokenHash],
    );

    const session = result.rows[0];

    if (
      !session ||
      session.revokedAt ||
      !session.isActive ||
      new Date(session.expiresAt) <= new Date()
    ) {
      await client.query('ROLLBACK');
      return { kind: 'invalid' };
    }

    // Refresh token reuse detection
    if (session.usedAt) {
      await client.query(
        `UPDATE refresh_sessions
            SET revoked_at = NOW()
          WHERE family_id = $1
            AND revoked_at IS NULL`,
        [session.familyId],
      );

      await client.query('COMMIT');

      return {
        kind: 'reuse',
        familyId: session.familyId,
        userId: session.userId,
        role: session.role
      };
    }

    // Mark old token as used
    const consumed = await client.query(
      `UPDATE refresh_sessions
          SET used_at = NOW()
        WHERE id = $1
          AND used_at IS NULL
          AND revoked_at IS NULL`,
      [session.id],
    );

    if (consumed.rowCount !== 1) {
      await client.query(
        `UPDATE refresh_sessions
            SET revoked_at = NOW()
          WHERE family_id = $1
            AND revoked_at IS NULL`,
        [session.familyId],
      );

      await client.query('COMMIT');

      return {
        kind: 'reuse',
        familyId: session.familyId,
      };
    }

    // Create replacement refresh token
    await client.query(
      `INSERT INTO refresh_sessions
         (family_id, user_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [session.familyId, session.userId, newTokenHash, expiresAt],
    );

    await client.query('COMMIT');

    return {
      kind: 'rotated',
      familyId: session.familyId,
      user: {
        userId: Number(session.userId),
        email: session.email,
        role: session.role,

        sellerId:
          session.sellerId === null
            ? null
            : Number(session.sellerId),

        sellerName: session.sellerName,

        adminId:
          session.adminId === null
            ? null
            : Number(session.adminId),
      },
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}


// Revoke all refresh tokens belonging to the token's family
export async function revokeRefreshToken(tokenHash) {
  await postgresPool.query(
    `UPDATE refresh_sessions
        SET revoked_at = NOW()
      WHERE family_id = (
        SELECT family_id
        FROM refresh_sessions
        WHERE token_hash = $1
      )
      AND revoked_at IS NULL`,
    [tokenHash],
  );
}

export async function findAuthUserById(userId) {
  const result = await postgresPool.query(
    `SELECT
        auth_user.user_id AS "userId",
        auth_user.email,
        auth_user.role,
        auth_user.is_active AS "isActive",
        seller.seller_id AS "sellerId",
        admin.admin_id AS "adminId"
     FROM auth_users AS auth_user
     LEFT JOIN sellers AS seller
       ON seller.user_id = auth_user.user_id
     LEFT JOIN admin_profiles AS admin
       ON admin.user_id = auth_user.user_id
     WHERE auth_user.user_id = $1`,
    [userId],
  );

  const row = result.rows[0];

  if (!row) return null;

  return {
    ...row,
    userId: Number(row.userId),
    sellerId: row.sellerId === null ? null : Number(row.sellerId),
    adminId: row.adminId === null ? null : Number(row.adminId),
  };
}