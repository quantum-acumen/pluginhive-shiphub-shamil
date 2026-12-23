import { postgresPool as pool } from '../../core/config/postgres.js';

export async function findSellersWithPickupCount({
  pickupAddressCount = null,
  allowGreater = false,
} = {}) {
  const params = [];
  let havingClause = '';

  if (pickupAddressCount !== null && pickupAddressCount !== undefined) {
    params.push(pickupAddressCount);
    const operator = allowGreater ? '>' : '=';
    havingClause = `HAVING COUNT(sa.address_id) ${operator} $1`;
  }

  const query = `
    SELECT
      s.seller_id AS id,
      s.name,
      au.email,
      COUNT(sa.address_id)::int AS pickup_address_count
    FROM sellers s
    LEFT JOIN pickup_addresses sa ON s.seller_id = sa.seller_id
    INNER JOIN auth_users au on s.user_id = au.user_id
    GROUP BY s.seller_id, s.name, au.email
    ${havingClause}
    ORDER BY s.seller_id ASC
  `;

  const { rows } = await pool.query(query, params);
  return rows;
}

export async function findSellersWithoutPickupAddresses() {
  const query = `
    SELECT
      s.seller_id AS id,
      s.name,
      au.email
    FROM sellers s
    INNER JOIN auth_users au ON au.user_id = s.user_id
    WHERE NOT EXISTS (
      SELECT 1
      FROM pickup_addresses sa
      WHERE sa.seller_id = s.seller_id
    )
    ORDER BY s.seller_id ASC
  `;

  const { rows } = await pool.query(query);
  return rows;
}

export async function findSellerById(id) {
  const query = `
    SELECT
      s.seller_id AS id,
      s.name,
      au.email
    FROM sellers s
    INNER JOIN auth_users au ON au.user_id = s.user_id
    WHERE s.seller_id = $1
  `;

  const { rows } = await pool.query(query, [id]);
  return rows[0] ?? null;
}

export async function findSellersByIds(ids) {
  if (!ids || ids.length === 0) {
    return [];
  }

  const query = `
    SELECT
      s.seller_id AS id,
      s.name,
      au.email
    FROM sellers s
    INNER JOIN auth_users au ON au.user_id = s.user_id
    WHERE s.seller_id = ANY($1::int[])
  `;

  const { rows } = await pool.query(query, [ids]);
  return rows;
}
