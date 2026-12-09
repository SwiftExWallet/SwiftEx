// RWA balances use the wallet home token list's rule (src/Dashboard/InvestmentChart.js renderItem):
//   amount = (parseFloat(item.balance) || 0).toFixed(3)
//   value  = "$" + (balance * price).toFixed(2)
//   hidden = "X.XXX" / "$X.XX"
const { fmtBalance, fmtBalanceUsd } = require("../utils/amounts");

// The home's inline expressions, copied verbatim, as the reference.
const homeAmount = (balance) => (parseFloat(balance) || 0).toFixed(3);
const homeUsd = (balance, price) => "$" + ((parseFloat(balance) || 0) * (parseFloat(price) || 0)).toFixed(2);

describe("fmtBalance matches the wallet home token list", () => {
  it.each([
    ["0", "0.000"],
    ["1234.5678", "1234.568"],
    ["0.00001234", "0.000"],
    ["1.87", "1.870"], // 1.87 USDC
    ["0.0055", "0.005"], // 0.0055 AAPLon (float 0.00549999… rounds down, same as home)
  ])("%s -> %s", (input, expected) => {
    expect(fmtBalance(input)).toBe(homeAmount(input));
    expect(fmtBalance(input)).toBe(expected);
    expect(fmtBalance(Number(input))).toBe(expected); // numbers and strings alike
  });

  it.each([
    ["0", 1, "$0.00"],
    ["1234.5678", 1, "$1234.57"],
    ["0.00001234", 350.47, "$0.00"],
    ["1.87", 1, "$1.87"],
    ["0.0055", 350.47, "$1.93"],
  ])("value of %s at $%s -> %s", (amount, price, expected) => {
    const usd = Number(amount) * price;
    expect(fmtBalanceUsd(usd)).toBe(homeUsd(amount, price));
    expect(fmtBalanceUsd(usd)).toBe(expected);
  });

  it("hidden balances look like home", () => {
    expect(fmtBalance("1.87", false)).toBe("X.XXX");
    expect(fmtBalanceUsd(1.87, false)).toBe("$X.XX");
  });

  it("unknown / empty -> zero, like home", () => {
    expect(fmtBalance(null)).toBe(homeAmount(null));
    expect(fmtBalance("")).toBe("0.000");
    expect(fmtBalanceUsd(undefined)).toBe("$0.00");
  });
});
