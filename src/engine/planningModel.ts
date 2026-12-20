/** Selected planning model; empirical forecast qualification is a separate claim. */
export const PLANNING_MARKET_MODEL = Object.freeze({
  id: "joint-gaussian-log-cpi-ar1-v1",
  name: "Joint market + persistent inflation",
  description: "Stocks and bonds have correlated log returns; inflation follows a correlated, persistent log-CPI process.",
});
