export function ok(data = null) {
  return {
    isValid: true,
    errors: null,
    data,
  };
}

export function fail(fields, message = 'Validation error') {
  return {
    isValid: false,
    errors: {
      message,
      fields,
      details: Object.entries(fields)
        .map(([key, value]) => `${key}: ${value}`)
        .join(', '),
    },
    data: null,
  };
}
