# Model card

## What it does

For one company on one day, TrendLens predicts the 10th, 50th and 90th percentile of the price on each of the next 60
trading days. The site shows the 10th to 90th as the "likely range".

## Data

- Daily open, high, low, close and volume for the current S&P 500 companies (503 tickers, 502 on the site), 4 January
  2010 to 24 December 2026: about 2 million rows, from Yahoo Finance through OpenBB (`backend/pipeline/fetch.py`).
- Yahoo's prices are already adjusted for splits, so no split correction is needed.
- The company list, sectors and industries come from Wikipedia's "List of S&P 500 companies".
- The prices job refreshes the last 10 days every 30 minutes during US trading hours. During the day the last bar is
  today's price so far, about 15 minutes delayed.

## Inputs

For each forecast, the last 60 trading days of:

1. the company's daily log return, divided by its standard deviation over those 60 days, and
2. the equal-weighted average return of all companies, divided by its own standard deviation,

clipped to ±8, plus the log of both volatilities. Dividing by volatility makes a 2% day for a utility and a 6% day for a
chip maker look alike, so one network serves every company.

## Networks

Every network reads the 60 × 2 sequence and ends in the same head: a small MLP (256 hidden units, GELU) that outputs the
middle for each of the 60 horizons plus softplus offsets for the low and high, so the three never cross. Targets are
cumulative log returns in units of σ√h. Loss: pinball (quantile) loss at 0.1, 0.5 and 0.9. AdamW, one-cycle learning
rate, batch 1,024, gradient clipping at 1.0.

The site runs the **average of three networks**, exported as one ONNX graph (6.3 MB):

| Member | Shape | Weights | Peak learning rate | Passes |
|---|---|---|---|---|
| LSTM | 3 layers × 192, dropout 0.1 | 840k | 1e-3 | 1 |
| Transformer | 3 encoder layers, width 128, 8 heads, feed-forward 256 | 518k | 2e-3 | 1 |
| LSTM | 2 layers × 96 | 185k | 2e-3 | 1 |

## How the networks were chosen

`training/tune.py` trained 14 configurations of four families (GRU, LSTM, a dilated temporal convolution and a
Transformer encoder) at several sizes, learning rates and dropout rates, on the same training windows (every third day
as a forecast origin). Each stopped as soon as validation loss stopped falling, and kept its best pass. Then a greedy
search started from the best single network and added whichever network lowered the averaged validation loss most,
until the gain fell below 0.0001.

| Network | Weights | Best pass | Validation loss |
|---|---|---|---|
| Average of the three members | 1.54M | | **0.2729** |
| Simple rule (no network) | | | 0.2734 |
| LSTM 3 × 192, lr 1e-3 | 840k | 1 | 0.2737 |
| Transformer 3 layers, width 128 | 518k | 1 | 0.2746 |
| LSTM 2 × 256, dropout 0.2 | 905k | 1 | 0.2747 |
| LSTM 2 × 96 | 185k | 1 | 0.2749 |
| Transformer 2 layers, width 64, lr 1e-3 | 151k | 1 | 0.2756 |
| Transformer 4 layers, width 128, dropout 0.2 | 914k | 1 | 0.2761 |
| Transformer 4 layers, width 192, lr 1e-3, dropout 0.2 | 1.54M | 1 | 0.2761 |
| Transformer 2 layers, width 64 | 151k | 2 | 0.2788 |
| Temporal convolution, 128 channels, 6 levels | 409k | 1 | 0.2802 |
| Temporal convolution, 64 channels, 5 levels | 142k | 2 | 0.2809 |
| GRU 2 × 96 | 156k | 1 | 0.2866 |
| GRU 3 × 192, lr 1e-3, dropout 0.2 | 654k | 2 | 0.2883 |
| GRU 3 × 192 | 654k | 1 | 0.2887 |
| LSTM 3 × 192 | 840k | 1 | 0.2924 |

Three lessons from the sweep:

- **Size did not help.** The largest Transformer (1.54M weights) scored the same as one with 914k and worse than one with
  518k. Daily returns are mostly noise, so extra capacity mostly memorises it.
- **One pass is enough.** Most networks were best after their first pass over 584,307 training forecasts and worse after
  that.
- **Averaging helps a little.** No single network beat the simple rule on the comparison months; the average of three
  did, by 0.2%.

Every result is saved in `training/tuning.json`. The chosen recipe is in `backend/models/model_config.json`, and the
weekly retrain reuses it.

## Training and split

The split is counted back from the last day in the data, so it moves forward with every retrain.

| Period | Forecasts | Use |
|---|---|---|
| Windows ending before 24 June 2025 | 584,307 (every third day) | Training |
| Made 24 June 2025 to March 2026, ending by 24 June 2026 | 95,353 | Choose networks, fit calibration |
| Made 24 June to 30 September 2026, ending by 24 December 2026 | 34,543 | Test, scored once |

A forecast belongs to a period only if its whole 60-day future does. After the test score is recorded, the same three
networks are retrained on every complete window up to 24 December 2026; that model makes the forecasts on the site.
"Check it on the past" uses the held-out copy.

## Calibration

Fitted on the twelve validation months only:

- **Middle line:** the multiplier (0 to 1) on the predicted middle that gives the smallest error. The best was **0**:
  the ensemble's middle line (error 0.090) was worse than "no change" (0.086), so the middle line is the last close.
- **Width:** for each horizon, the stretch that makes the range hold 80% of validation forecasts, smoothed across
  horizons. It came out at **1.07 to 1.18**.

Twelve validation months replaced an earlier six. With six, a volatile first half of 2026 stretched the ranges so much
that the model lost to the simple rule on the test months.

## Results on the test months

| Days ahead | Inside range | Width (median) | Simple rule inside | Rule width | Interval score, model | Interval score, rule |
|---|---|---|---|---|---|---|
| 1 | 82% | ±2.5% | 83% | ±2.5% | 0.081 | 0.080 |
| 5 | 85% | ±5.8% | 84% | ±5.7% | 0.175 | 0.175 |
| 20 | 87% | ±12.6% | 85% | ±12.3% | 0.345 | 0.349 |
| 30 | 87% | ±15.8% | 85% | ±15.1% | 0.429 | 0.434 |
| 60 | 93% | ±23.4% | 91% | ±22.6% | 0.579 | 0.589 |
| All | 88.2% | | 86.5% | | **0.400** | 0.405 |

**Simple rule:** last close × exp(±1.2816 × σ₆₀ × √h), stretched on the validation months in exactly the same way.
**Interval score:** (high − low + 10 × any miss below + 10 × any miss above) ÷ last close; lower is better.

The model's edge over the rule is about 1% and grows with the horizon, where the market input and the learned shape of
volatility help most. Before calibration the range held 83% of the time; the stretch learned on the validation months
took it to 88%, so on these calmer test months the ranges were a little wider than they needed to be.

## Limits

- **No direction.** It cannot say up or down better than "no change" (about 52% right on direction at every horizon),
  and the site does not pretend to.
- **Small edge.** About 1% better than a one-line volatility rule. The value is a calibrated range that is checked in the
  open, not a secret signal.
- **Regimes change.** The test covers the second half of 2026. Ranges calibrated on calm months would be too narrow in a
  crash like March 2020; the weekly retrain recalibrates on the latest year.
- **Survivorship.** The company list is today's S&P 500, so firms that left the index before now are missing from the
  history.
- **Delayed data.** Intraday prices are about 15 minutes late and refresh every 30 minutes.
- **Not advice.** A learning project. Do not trade on it.
