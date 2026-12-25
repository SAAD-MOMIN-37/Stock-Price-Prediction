# Model card

## What it does

For one company on one day, TrendLens predicts the 10th, 50th and 90th percentile of the price on each of the next 60
trading days. The site shows the 10th to 90th as the "likely range".

## Data

- Daily closes for 501 S&P 500 companies, 4 January 2010 to 30 December 2016 (1,762 trading days), from the Kaggle
  "New York Stock Exchange" dataset (`prices.csv`, `securities.csv`).
- Prices in the file are not adjusted for splits. `split_adjust` finds day-to-day jumps that match a common split ratio
  (2:1, 3:1, 7:1, 3:2 and so on) within 5% and rescales the earlier history. It found and undid **100 splits**.

## Inputs

For each forecast, the last 60 trading days of:

1. the company's daily log return, divided by its standard deviation over those 60 days, and
2. the equal-weighted market average return, divided by its own standard deviation,

clipped to ±8, plus the log of both volatilities. Dividing by volatility makes a 2% day for a utility and a 6% day for a
chip maker look alike, so one network serves every company.

## Network

Two-layer GRU (hidden size 96, dropout 0.1) over the 60-day sequence, then a small MLP that outputs 3 × 60 numbers: the
middle, plus softplus offsets for the low and high so the three never cross. Targets are cumulative log returns in units
of σ√h. Loss: pinball (quantile) loss. About 150,000 parameters; the ONNX file is 630 KB.

## Training and split

| Period | Forecasts | Use |
|---|---|---|
| Windows ending by 31 Dec 2015 | 665,415 | Training |
| Made Jan to early Apr 2016, ending by 30 Jun 2016 | 32,403 | Pick epochs, fit calibration |
| Made 1 Jul to 5 Oct 2016, ending by 30 Dec 2016 | 33,506 | Test, scored once |

A forecast belongs to a period only if its whole 60-day future does. AdamW, one-cycle learning rate (peak 2e-3),
batch 1,024. Validation loss was lowest after **2 epochs** and rose after that, so the held-out and final models train
for 2 epochs. The final model is retrained on every complete window up to 30 December 2016.

## Calibration

Fitted on the validation months only:

- **Middle line:** the multiplier (0 to 1) on the predicted middle that gives the smallest error. The best was **0**:
  the network's middle line was worse than "no change", so the middle line is the last close.
- **Width:** for each horizon, the stretch that makes the range hold 80% of validation forecasts, smoothed across
  horizons. It came out at about **1.19 to 1.23**: the raw network was over-confident.

Before calibration the test range held only 67% of the time; after, 83%.

## Results on the test months

| Days ahead | Inside range | Width (median) | Simple rule inside | Rule width | Interval score, model | Interval score, rule |
|---|---|---|---|---|---|---|
| 1 | 86% | ±1.8% | 86% | ±1.8% | 0.053 | 0.053 |
| 5 | 86% | ±4.1% | 85% | ±3.9% | 0.117 | 0.118 |
| 20 | 86% | ±7.7% | 86% | ±7.8% | 0.209 | 0.218 |
| 30 | 84% | ±9.3% | 83% | ±9.4% | 0.264 | 0.275 |
| 60 | 79% | ±13.7% | 76% | ±12.8% | 0.423 | 0.433 |
| All | 82.7% | | 82.2% | | 0.266 | 0.274 |

**Simple rule:** last close × exp(±1.2816 × σ₆₀ × √h), stretched on validation in exactly the same way. **Interval
score:** (high − low + 10 × any miss below + 10 × any miss above) ÷ last close; lower is better.

The model's edge over the rule is small (about 3%) and grows with the horizon, where the market input and the learned
shape of volatility help most.

## Limits

- **No direction.** It cannot say up or down better than "no change", and the site does not pretend to.
- **One regime.** The test covers the second half of 2016 only. Ranges would be too narrow in a crash like March 2020.
- **Old data.** Forecasts are for early 2017. The method would need fresh prices to be useful today.
- **Survivorship.** The dataset lists companies in the S&P 500 at the time it was made, so firms that dropped out earlier
  are missing.
- **Not advice.** A learning project. Do not trade on it.
