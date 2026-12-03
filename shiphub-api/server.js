import http from 'node:http';
import { config } from './config.js';
import { logger } from './libs/logger.js';
import { HttpError } from './libs/http-error.js';
import { getAllOrders, getOrderById, createOrder, updateOrder } from './order-store.js';
import {
  isValidObject,
  isValidString,
  isValidOrderId,
  isValidPatchFields,
  isValidStatus,
} from './libs/validation.js';

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB limit

function sendJson(res, statusCode, payload) {
  if (res.headersSent) return;
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function applyCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;

  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw new HttpError(413, 'Request payload too large');
    }
    chunks.push(chunk);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};

  if (!req.headers['content-type']?.includes('application/json')) {
    throw new HttpError(415, 'Content-Type must be application/json');
  }

  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Malformed JSON in request body');
  }
}


function handleError(err, req, res) {
  let statusCode = err.statusCode || err.status || 500;
  let message = err.message || 'Internal Server Error';

  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    statusCode = 400;
    message = 'Malformed JSON in request body';
  }

  if (statusCode >= 500) {
    logger.error({ err, method: req.method, url: req.url }, message);
  }

  sendJson(res, statusCode, {
    error: message,
    details: err.details || null,
    fields: err.fields || null,
  });
}

const server = http.createServer(async (req, res) => {
  const startTime = Date.now();
  const method = req.method || 'GET';

  // Request logger on response finish
  res.on('finish', () => {
    const durationMs = Date.now() - startTime;
    logger.info(`${method} ${req.url} ${res.statusCode} - ${durationMs}ms`);
  });

  applyCorsHeaders(res);

  // Handle CORS preflight
  if (method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  try {
    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    // Normalize trailing slash (keep "/" as "/")
    const pathname =
      parsedUrl.pathname.length > 1
        ? parsedUrl.pathname.replace(/\/+$/, '')
        : parsedUrl.pathname;

    // GET /
    if (method === 'GET' && pathname === '/') {
      return sendJson(res, 200, { success: true, message: 'ShipHub API is running' });
    }

    // GET /health
    if (method === 'GET' && pathname === '/health') {
      return sendJson(res, 200, { success: true, message: 'ShipHub API is Healthy' });
    }

    // GET /orders
    if (method === 'GET' && pathname === '/orders') {
      const filters = {
        status: parsedUrl.searchParams.get('status') || undefined,
        searchQuery: parsedUrl.searchParams.get('search') || undefined,
      };
      const orders = await getAllOrders(filters);
      return sendJson(res, 200, { success: true, count: orders.length, data: orders });
    }

    // POST /orders
    if (method === 'POST' && pathname === '/orders') {
      const body = await readJsonBody(req);

      if (!isValidObject(body)) {
        throw new HttpError(400, 'Invalid request body');
      }

      const { customer, product } = body;
      if (!customer || !product) {
        throw new HttpError(400, 'Missing required fields');
      }
      if (!isValidString(customer) || !isValidString(product)) {
        throw new HttpError(400, 'Invalid field types');
      }

      const order = await createOrder(customer.trim(), product.trim());
      return sendJson(res, 201, { success: true, data: order });
    }

    // Match /orders/:id
    const orderIdMatch = pathname.match(/^\/orders\/([^/]+)$/);
    if (orderIdMatch) {
      const orderId = decodeURIComponent(orderIdMatch[1]);

      // GET /orders/:id
      if (method === 'GET') {
        const order = await getOrderById(orderId);
        if (!order) {
          logger.debug(`Error with finding this order ${orderId} with type ${typeof orderId}`);
          throw new HttpError(404, 'Order not found');
        }
        return sendJson(res, 200, { success: true, data: order });
      }

      // PATCH /orders/:id
      if (method === 'PATCH') {
        const updates = await readJsonBody(req);

        if (!isValidOrderId(orderId)) {
          throw new HttpError(400, 'Invalid order ID format');
        }
        if (!isValidObject(updates)) {
          throw new HttpError(400, 'Invalid request body');
        }
        if (!isValidPatchFields(updates)) {
          throw new HttpError(400, 'Invalid patch fields');
        }
        if (updates.status && !isValidStatus(updates.status)) {
          throw new HttpError(400, 'Invalid Status');
        }

        const updatedOrder = await updateOrder(orderId, updates);
        if (!updatedOrder) {
          throw new HttpError(404, 'Order not found');
        }

        return sendJson(res, 200, { success: true, data: updatedOrder });
      }
    }

    // 404 Not Found
    throw new HttpError(404, `Route not found: ${req.url}`);
  } catch (err) {
    handleError(err, req, res);
  }
});

server.listen(config.port, '0.0.0.0', () => {
  logger.info(`ShipHub API running at http://localhost:${config.port}`);
});

server.on('error', (err) => {
  logger.error({ err }, 'Server failed to start, Exiting with code 1');
  process.exit(1);
});
