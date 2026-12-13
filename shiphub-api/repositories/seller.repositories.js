import { postgresPool as pool } from '../config/postgres.js';
import { Order } from '../models/mongoose-models/order-model.js';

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

export async function findPaginatedItemsBySeller({
  sellerId,
  statuses,
  searchRegex,
  skip,
  limit
}) {
    const itemMatch = {
        'items.sellerId': sellerId,
        ...(statuses && { 'items.status': { $in: statuses } }),
    };

    const pipeline = [
        // 1. Pre-filter orders before $unwind so MongoDB can leverage indexes on items.sellerId
        { $match: itemMatch },

        // 2. Flatten embedded items array
        { $unwind: '$items' },

        // 3. Filter unwound items strictly to this seller (and optional item status)
        { $match: itemMatch },

        // 4. Optional search filter on item name or type
        ...(searchRegex
        ? [
            {
                $match: {
                $or: [
                    { 'items.name': { $regex: searchRegex, $options: 'i' } },
                    { 'items.type': { $regex: searchRegex, $options: 'i' } },
                ],
                },
            },
            ]
        : []),

    // 5. Sort BEFORE $project while items.priority is still accessible
    { $sort: { 'items.priority': 1, createdAt: -1, id: 1 } },

    // 6. Shape output fields
    {
        $project: {
            _id: 0,
            orderId: '$id',
            customer: 1,
            orderStatus: '$status',
            createdAt: 1,
            name: '$items.name',
            item_id: '$items.item_id',
            type: '$items.type',
            status: '$items.status',
            pickUpAdress: '$items.pickUpAdress'
        },
    },

    // 7. Paginate and count in a single pass
    {
      $facet: {
        data: [{ $skip: skip }, { $limit: limit }],
        total: [{ $count: 'count' }],
      },
    },
  ];

  const [result] = await Order.aggregate(pipeline);

  return {
    rows: result?.data ?? [],
    total: result?.total[0]?.count ?? 0,
  };
}


export async function findOrderItemForSeller({ itemId, sellerId }) {
    const [result] = await Order.aggregate([
        {
            $match: {
                items: {
                    $elemMatch: {
                        item_id: itemId,
                        sellerId: String(sellerId)
                    },
                },
            },
        },
        { $unwind: '$items' },
        {
            $match: {
                'items.item_id': itemId,
                'items.sellerId': String(sellerId),
            },
        },
        {
            $project: {
                _id: 0,
                orderId: '$id',
                orderStatus: '$status',
                customer: 1,
                item: {
                    itemId: '$items.item_id',
                    name: '$items.name',
                    type: '$items.type',
                    sellerId: '$items.sellerId',
                    status: '$items.status',
                    pickupAddress: '$items.pickUpAdress',
                },
            },
        },
    ]);

    return result ?? null;
}
