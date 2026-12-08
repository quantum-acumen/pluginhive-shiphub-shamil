export function mockExpressQuotes({ weightGrams }) {
    if (weightGrams > 30000) {
        return null;
    }

    const weightKg = weightGrams / 1000;

    return [
        {
            service: "STANDARD",
            estimated_days: 4,
            amount: Math.round(50 + weightKg * 15),
            currency: "INR",
        },
        {
            service: "EXPRESS",
            estimated_days: 2,
            amount: Math.round(80 + weightKg * 25),
            currency: "INR",
        },
  ];
}