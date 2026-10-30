"""Train the drums difficulty model and write src/services/difficulty/difficultyModelDrums.js.

    python tools/difficulty/train_drums.py <work dir> [--out src/services/difficulty/difficultyModelDrums.js]

<work dir> holds ss_drums_features.csv (songsterr-features.mjs over songsterr-collect.mjs ... drums): one
drum track per song with two independent ratings, Songsterr's track difficulty (`ss_diff`) and the official
Rock Band drum tier (`rb`, 0 Warmup .. 6 Impossible, from rb-drums-collect.mjs).
Needs numpy, pandas, scipy, scikit-learn. See tools/difficulty/README.md.

Same model form as train.py: value = a + b * (intercept + sum_i w_i * z_i), z_i = (log1p(k_i * x_i) - mu_i) / sd_i,
ridge with w_i >= 0. Target = the mean of the two raters' percentile ranks (0..1), so `value` is "the share of
the training parts this one is harder than"; level cuts = target quantiles 10 / 35 / 65 / 90 % (the same level
mix as the guitar model). a, b = linear calibration of the cross-validated predictions.
"""
import argparse, json, os, warnings
import numpy as np, pandas as pd
from scipy.stats import spearmanr
from sklearn.linear_model import Ridge
from sklearn.model_selection import GroupKFold

warnings.filterwarnings('ignore')

# feature -> (dimension, k in log1p(k * x))
DRUM_FEATS = {
    'nps': ('speed', 1), 'nps_p50': ('speed', 1), 'nps_max': ('speed', 1), 'fast_frac': ('speed', 10),
    'vfast_frac': ('speed', 10),
    'hand_hits_ps': ('hands', 1), 'hand_nps_max': ('hands', 1), 'hand_fast_frac': ('hands', 10),
    'hand_vfast_frac': ('hands', 10), 'two_hands_frac': ('hands', 10),
    'tom_frac': ('kit', 10), 'tom_ps': ('kit', 1), 'crash_ps': ('kit', 1), 'kit_move_ps': ('kit', 1),
    'hand_pieces': ('kit', 1), 'fill_bar_frac': ('kit', 10),
    'kick_ps': ('feet', 1), 'kick_nps_max': ('feet', 1), 'kick_fast_frac': ('feet', 10),
    'kick_vfast_frac': ('feet', 10), 'kick_run_max': ('feet', 0.1), 'pedal_hat_ps': ('feet', 1),
    'limbs_mean': ('coordination', 1), 'limbs3_frac': ('coordination', 10), 'kick_alone_frac': ('coordination', 10),
    'kick_off8_frac': ('coordination', 10), 'snare_off8_frac': ('coordination', 10),
    'd_ghost': ('technique', 10), 'd_accent': ('technique', 10), 'd_flam': ('technique', 10), 'd_roll': ('technique', 10),
    'd_open_hat': ('technique', 10), 'd_choke': ('technique', 10), 'd_rim': ('technique', 10), 'd_bell': ('technique', 10),
    'hat_change_ps': ('technique', 1), 'dyn_range': ('technique', 10), 'drum_tech_kinds': ('technique', 1),
    'sixteenth_frac': ('rhythm', 10), 'tuplet_frac': ('rhythm', 10), 'off8_frac': ('rhythm', 10), 'rhythm_entropy': ('rhythm', 1),
    'unique_measures': ('material', 0.1), 'unique_beats': ('material', 0.1), 'novel_frac': ('material', 10),
    'beat_novel_frac': ('material', 10), 'vocab': ('material', 1),
}
ALPHAS = (5, 10, 20, 40, 80, 150, 300)


def transform(df):
    return np.column_stack([np.log1p(np.clip(df[f].astype(float).values, 0, None) * DRUM_FEATS[f][1]) for f in DRUM_FEATS])


def fit(X, y, alpha):
    mu, sd = X.mean(0), X.std(0) + 1e-9
    return mu, sd, Ridge(alpha=alpha, positive=True).fit(np.clip((X - mu) / sd, -4, 4), y)


def predict(model, X):
    mu, sd, m = model
    return m.predict(np.clip((X - mu) / sd, -4, 4))


def cv_predict(X, y, groups, alpha, folds=5):
    p = np.zeros(len(y))
    for tr, te in GroupKFold(folds).split(X, y, groups):
        p[te] = predict(fit(X[tr], y[tr], alpha), X[te])
    return p


def export(model, cal, cuts, X):
    mu, sd, m = model
    contrib = np.clip((X - mu) / sd, -4, 4) * m.coef_
    dims = sorted(set(v[0] for v in DRUM_FEATS.values()))
    total = float(m.coef_.sum()) or 1.0
    return {
        'dimensionShare': {d: round(float(sum(m.coef_[i] for i, f in enumerate(DRUM_FEATS) if DRUM_FEATS[f][0] == d)) / total, 4) for d in dims},
        'intercept': round(float(m.intercept_), 6),
        'calibration': {'a': round(cal[0], 6), 'b': round(cal[1], 6)},
        'levelCuts': [round(float(c), 4) for c in cuts],
        'features': [{'name': f, 'dimension': DRUM_FEATS[f][0], 'k': DRUM_FEATS[f][1], 'mean': round(float(mu[i]), 6),
                      'std': round(float(sd[i]), 6), 'weight': round(float(m.coef_[i]), 6)}
                     for i, f in enumerate(DRUM_FEATS) if m.coef_[i] > 1e-6],
        'dimensionCuts': {d: [round(float(v), 5) for v in np.quantile(
            contrib[:, [i for i, f in enumerate(DRUM_FEATS) if DRUM_FEATS[f][0] == d]].sum(1), [0.10, 0.35, 0.65, 0.90])] for d in dims},
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('work')
    ap.add_argument('--out', default=os.path.join(os.path.dirname(__file__), '..', '..', 'src', 'services', 'difficulty', 'difficultyModelDrums.js'))
    args = ap.parse_args()

    df = pd.read_csv(os.path.join(args.work, 'ss_drums_features.csv'))
    df = df[(df.n_onsets >= 30) & df.ss_diff.notna() & df.rb.notna()]
    df = df.sort_values('views', ascending=False).drop_duplicates('songId').reset_index(drop=True)
    song = df.songId.astype(str).values
    ss_rank = df.ss_diff.rank(pct=True).values
    rb_rank = df.rb.rank(pct=True).values
    y = (ss_rank + rb_rank) / 2
    X = transform(df)
    report = []
    report.append(f'parts: {len(df)} drum tracks (one per song), Songsterr difficulty {int(df.ss_diff.min())}..{int(df.ss_diff.max())}, '
                  f'Rock Band tier {int(df.rb.min())}..{int(df.rb.max())}')
    report.append(f'rater agreement (Songsterr vs Rock Band): Spearman {spearmanr(df.ss_diff, df.rb).statistic:.3f}')

    best = None
    for alpha in ALPHAS:
        rho = spearmanr(cv_predict(X, y, song, alpha), y).statistic
        if best is None or rho > best[1]:
            best = (alpha, rho)
    alpha = best[0]
    p = cv_predict(X, y, song, alpha)
    b, a = np.polyfit(p, y, 1)
    cal = (float(a), float(b))
    v = cal[0] + cal[1] * p
    cuts = np.quantile(y, [0.10, 0.35, 0.65, 0.90])
    lvl = lambda x: np.digitize(x, cuts)
    ly, lp = lvl(y), lvl(v)
    report.append(f'5-fold CV grouped by song (alpha {alpha}): Spearman {spearmanr(v, y).statistic:.3f} vs both raters, '
                  f'{spearmanr(v, df.ss_diff).statistic:.3f} vs Songsterr, {spearmanr(v, df.rb).statistic:.3f} vs Rock Band; '
                  f'level exact {np.mean(ly == lp):.0%}, within 1 level {np.mean(abs(ly - lp) <= 1):.0%}')
    # One rater as the target, the other one as the judge: does the model learn difficulty, not one rater's formula?
    p_ss = cv_predict(X, ss_rank, song, alpha)
    p_rb = cv_predict(X, rb_rank, song, alpha)
    report.append(f'cross-rater: trained on Songsterr -> Spearman {spearmanr(p_ss, df.rb).statistic:.3f} with Rock Band; '
                  f'trained on Rock Band -> {spearmanr(p_rb, df.ss_diff).statistic:.3f} with Songsterr')

    model = fit(X, y, alpha)
    out = {'version': 1, 'trainedOn': {'songs': int(len(df))}, 'model': export(model, cal, cuts, X)}
    shares = out['model']['dimensionShare']
    report.append('weight share ' + ', '.join(f'{k} {v:.0%}' for k, v in sorted(shares.items(), key=lambda x: -x[1]) if v > 0))
    top = sorted(out['model']['features'], key=lambda f: -f['weight'])[:8]
    report.append('strongest features ' + ', '.join(f['name'] for f in top))

    header = ('// Generated by tools/difficulty/train_drums.py - do not edit by hand. Retrain instead (tools/difficulty/README.md).\n'
              '// Validation at generation time:\n' + ''.join(f'//   {line}\n' for line in report))
    with open(args.out, 'w', encoding='utf8', newline='\n') as fh:
        fh.write(header + 'const DRUMS_DIFFICULTY_MODEL = ' + json.dumps(out, indent=2) + ';\n\nexport default DRUMS_DIFFICULTY_MODEL;\n')
    print('\n'.join(report))
    print('wrote', os.path.abspath(args.out))


if __name__ == '__main__':
    main()
