# Model card

## What it does

For one company on one day, TrendLens predicts the 10th, 50th and 90th percentile of the price on each of the next 60
trading days. The site shows the 10th to 90th as the "likely range".

## Data

- Daily open, high, low, close and volume for US-listed ordinary shares and ADRs, 4 January 2010 to 24 December 2026,
  from Yahoo Finance through OpenBB (`backend/pipeline/fetch.py --universe all`). The company list is Nasdaq's symbol
  directory, about 5,500 names.
- Only stocks that trade enough are used: over their last 250 sessions, a median price of at least $1 and a median traded
  value of at least $1 million a day. S&P 500 members always stay. About 3,700 companies pass.
- Yahoo's prices are already adjusted for splits. Daily returns are clipped to ±0.9 in log terms, which removes data
  errors.
- During the day the last bar is today's price so far, about 15 minutes delayed.

## Inputs

For each forecast, the last 60 trading days of:

1. the company's daily log return, divided by its standard deviation over those 60 days, and
2. the equal-weighted average return of the S&P 500 members, divided by its own standard deviation,

clipped to ±8, plus the log of both volatilities. Dividing by volatility makes a 2% day for a utility and a 6% day for a
chip maker look alike, so one network serves every company.

## Networks

Every network reads the 60 × 2 sequence and ends in the same head: a small MLP (256 hidden units, GELU) that outputs the
middle for each of the 60 horizons plus softplus offsets for the low and high, so the three never cross. Targets are
cumulative log returns in units of σ√h. Loss: pinball (quantile) loss at 0.1, 0.5 and 0.9. AdamW, one-cycle learning
rate, batch 1,024, gradient clipping at 1.0.

The site runs the **average of five networks**, 7.98M weights in all, exported as one ONNX graph (32 MB):

| Member | Weights | Peak learning rate | Passes |
|---|---|---|---|
| Transformer, 6 layers, width 256 | 4.93M | 0.0005 | 1 |
| Temporal convolution, 128 channels, 6 levels | 409k | 0.002 | 2 |
| Transformer, 4 layers, width 128 | 914k | 0.002 | 1 |
| Transformer, 4 layers, width 192 | 1.54M | 0.001 | 1 |
| LSTM, 2 layers × 96 | 185k | 0.002 | 1 |

## How the networks were chosen

`training/tune.py` trained 11 configurations of four families (GRU, LSTM, a dilated temporal convolution and a
Transformer encoder) on the same windows, every third day as a forecast origin, on two T4 GPUs. Each kept its best pass.
A greedy search then started from the best single network and added whichever one lowered the averaged validation loss
most.

| Network | Weights | Validation loss |
|---|---|---|
| **Average of the five marked below** | 7.98M | **0.2747** |
| Simple rule | – | 0.2754 |
| **Transformer, 6 layers, width 256** | 4.93M | 0.2791 |
| **Temporal convolution, 128 channels, 6 levels** | 409k | 0.2792 |
| **Transformer, 4 layers, width 192** | 1.54M | 0.2793 |
| Temporal convolution, wide | 1.36M | 0.2798 |
| Transformer, 3 layers, width 128 | 518k | 0.2807 |
| **LSTM, 2 layers × 96** | 185k | 0.2825 |
| GRU, 2 layers × 96 | 156k | 0.2827 |
| LSTM, 2 layers × 256 | 905k | 0.2829 |
| **Transformer, 4 layers, width 128** | 914k | 0.2835 |
| LSTM, 3.3M weights | 3.34M | 0.2854 |
| LSTM, 3 layers × 192 | 840k | 0.2875 |

- **Size helped a little.** The largest Transformer was the best single network, but only by 0.0001 over a temporal
  convolution with a twelfth of its weights.
- **One or two passes are enough.** After that the networks memorise noise.
- **Averaging is what beats the rule.** No single network did on the comparison months; the average of five did, by 0.2%.

The chosen recipe is in `backend/models/model_config.json`.

## Training and split

The split is counted back from the last day in the data, so it moves forward with every retrain.

| Period | Forecasts | Use |
|---|---|---|
| Windows ending before 24 June 2025 | 3,262,353 (every third day) | Training |
| Made 24 June 2025 to March 2026, ending by 24 June 2026 | 668,399 | Choose networks, fit calibration |
| Made 24 June to 30 September 2026, ending by 24 December 2026 | 249,419 | Test, scored once |

A forecast belongs to a period only if its whole 60-day future does. After the test score is recorded, the same five
networks are trained again on every complete window up to 24 December 2026; that model makes the forecasts on the site.
"Check it on the past" uses the held-out copy.

## Calibration

Fitted on the twelve validation months only:

- **Middle line:** the multiplier (0 to 1) on the predicted middle that gives the smallest error on those months: **0.7**.
- **Width:** for each horizon, the stretch that makes the range hold 80% of validation forecasts, smoothed across
  horizons. It came out at **1.10 to 1.21**.

## Results on the test months

| Days ahead | Inside range | Width (median) | Simple rule inside | Rule width | Interval score, model | Interval score, rule |
|---|---|---|---|---|---|---|
| 1 | 84% | ±3.2% | 83% | ±3.2% | 0.105 | 0.106 |
| 5 | 85% | ±7.6% | 84% | ±7.3% | 0.236 | 0.237 |
| 20 | 84% | ±16.8% | 84% | ±15.9% | 0.490 | 0.486 |
| 30 | 83% | ±20.8% | 82% | ±19.5% | 0.606 | 0.605 |
| 60 | 82% | ±30.2% | 80% | ±28.5% | 0.881 | 0.890 |
| All | 83.3% | | 82.5% | | **0.5807** | 0.5821 |

**Simple rule:** last close × exp(±1.2816 × σ₆₀ × √h), stretched on the validation months in exactly the same way.
**Interval score:** (high − low + 10 × any miss below + 10 × any miss above) ÷ last close; lower is better.

Over 3,648 companies the model's edge over the rule is 0.25%: slightly better a day and 60 days ahead, slightly worse at 20
and 30. Before calibration the range held 75% of the time; the stretch took it to 83%.

## Limits

- **No direction.** The middle line missed by 15.4% on average and "no change" by 15.2%, and it called the direction right less than
  half the time. Use the range, not the line.
- **Tiny edge.** Close to a tie with a one-line volatility rule. The value is a calibrated range that is checked in the
  open, not a secret signal.
- **Regimes change.** The test covers the second half of 2026. Ranges calibrated on calm months would be too narrow in a
  crash like March 2020; the model has to be retrained by hand to learn from newer months.
- **Survivorship.** The list is today's listings, so companies that went bust or were bought before now are missing.
- **Delayed data.** Intraday prices are about 15 minutes late and refresh every 30 minutes for the S&P 500, once a day for the rest.
- **Not advice.** A learning project. Do not trade on it.
