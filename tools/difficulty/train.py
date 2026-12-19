"""Train the difficulty model and write src/services/difficulty/difficultyModel.js.

    python tools/difficulty/train.py <work dir> [--out src/services/difficulty/difficultyModel.js]

<work dir> holds the CSVs made by rs-features.mjs (rs_features.csv) and songsterr-features.mjs
(ss_rs_features.csv = guitar / bass with Songsterr difficulty, ss_piano_features.csv = piano anchors).
Needs numpy, pandas, scipy, scikit-learn. See tools/difficulty/README.md.

Model per instrument: value = a + b * (intercept + sum_i w_i * z_i), z_i = (log1p(k_i * x_i) - mu_i) / sd_i,
ridge with w_i >= 0 (every feature enters in its "more = harder" form). Target = Rocksmith SongDiffHard of
official arrangements; Songsterr difficulties are rank-mapped onto the Rocksmith distribution and weighted
SS_WEIGHT; piano anchors (level 0..4) are mapped to the level centres. a, b = linear calibration of the
cross-validated predictions (undoes the ridge shrinkage).
"""
import argparse, json, os, warnings
import numpy as np, pandas as pd
from scipy.stats import spearmanr
from sklearn.linear_model import Ridge
from sklearn.model_selection import GroupKFold, LeaveOneOut

warnings.filterwarnings('ignore')

# feature -> (dimension, k in log1p(k * x))
STRING_FEATS = {
    'nps_max': ('speed', 1), 'nps_p50': ('speed', 1), 'nps': ('speed', 1),
    'fast_frac': ('speed', 10), 'vfast_frac': ('speed', 10), 'onsets_per_beat_p90': ('speed', 1),
    'fret_p95': ('fretting', 1), 'high_frac': ('fretting', 10), 'shift_speed_p90': ('fretting', 0.1),
    'big_shift_ps': ('fretting', 10), 'span_p95': ('fretting', 1), 'str_move_mean': ('fretting', 1),
    'str_skip_frac': ('fretting', 10), 'fretted_frac': ('fretting', 10),
    'tech_kinds': ('technique', 1), 't_bend': ('technique', 10), 'bend_amt': ('technique', 1),
    't_slide': ('technique', 10), 't_uslide': ('technique', 10), 't_hopo': ('technique', 10),
    't_vib': ('technique', 10), 't_tap': ('technique', 10), 't_harm': ('technique', 10),
    't_pinch': ('technique', 10), 't_trem': ('technique', 10), 't_slap': ('technique', 10),
    't_pm': ('technique', 10), 't_mute': ('technique', 10), 't_accent': ('technique', 10),
    'sixteenth_frac': ('rhythm', 10), 'tuplet_frac': ('rhythm', 10), 'off8_frac': ('rhythm', 10),
    'offbeat_frac': ('rhythm', 10), 'rhythm_entropy': ('rhythm', 1),
    'chord_frac': ('chords', 10), 'chord3_frac': ('chords', 10), 'chord_change_ps': ('chords', 1),
    'unique_shapes': ('chords', 0.1), 'barre_frac': ('chords', 10), 'single_frac': ('chords', 10),
    'unique_measures': ('material', 0.1), 'novel_frac': ('material', 10), 'vocab': ('material', 1),
    'unique_beats': ('material', 0.1), 'beat_novel_frac': ('material', 10),
    'pitch_range': ('material', 0.1), 'pc_entropy': ('material', 1),
}
PIANO_FEATS = {
    'nps_max': ('speed', 1), 'fast_frac': ('speed', 10), 'r_nps_max': ('speed', 1), 'l_nps_max': ('speed', 1),
    'l_leap_speed_p90': ('hands', 0.1), 'r_leap_speed_p90': ('hands', 0.1), 'busy_hand2': ('hands', 1),
    'span_p95': ('hands', 0.1), 'poly_mean': ('hands', 1),
    'tuplet_frac': ('rhythm', 10), 'off8_frac': ('rhythm', 10), 'rhythm_entropy': ('rhythm', 1),
    'unique_measures': ('material', 0.1), 'unique_beats': ('material', 0.1), 'pc_entropy': ('material', 1),
}
ALPHA_STRING, ALPHA_PIANO, SS_WEIGHT = 20, 10, 3.0


def transform(df, spec):
    return np.column_stack([np.log1p(np.clip(df[f].astype(float).values, 0, None) * spec[f][1]) for f in spec])


def fit(X, y, w, alpha):
    mu, sd = X.mean(0), X.std(0) + 1e-9
    return mu, sd, Ridge(alpha=alpha, positive=True).fit((X - mu) / sd, y, sample_weight=w)


def predict(model, X):
    mu, sd, m = model
    return m.predict(np.clip((X - mu) / sd, -4, 4))


def quantile_map(src, ref):
    r = pd.Series(src).rank(pct=True).values
    return np.quantile(ref, np.clip(r - 0.5 / len(src), 0, 1))


def calibration(p, y):
    b, a = np.polyfit(p, y, 1)
    return float(a), float(b)


def export(spec, model, cal, cuts, X):
    mu, sd, m = model
    contrib = np.clip((X - mu) / sd, -4, 4) * m.coef_
    dims = sorted(set(v[0] for v in spec.values()))
    total = float(m.coef_.sum()) or 1.0
    return {
        'dimensionShare': {d: round(float(sum(m.coef_[i] for i, f in enumerate(spec) if spec[f][0] == d)) / total, 4) for d in dims},
        'intercept': round(float(m.intercept_), 6),
        'calibration': {'a': round(cal[0], 6), 'b': round(cal[1], 6)},
        'levelCuts': [round(float(c), 4) for c in cuts],
        'features': [{'name': f, 'dimension': spec[f][0], 'k': spec[f][1], 'mean': round(float(mu[i]), 6),
                      'std': round(float(sd[i]), 6), 'weight': round(float(m.coef_[i]), 6)}
                     for i, f in enumerate(spec) if m.coef_[i] > 1e-6],
        'dimensionCuts': {d: [round(float(v), 5) for v in np.quantile(
            contrib[:, [i for i, f in enumerate(spec) if spec[f][0] == d]].sum(1), [0.10, 0.35, 0.65, 0.90])] for d in dims},
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('work')
    ap.add_argument('--out', default=os.path.join(os.path.dirname(__file__), '..', '..', 'src', 'services', 'difficulty', 'difficultyModel.js'))
    args = ap.parse_args()
    W = lambda n: os.path.join(args.work, n)

    rs = pd.read_csv(W('rs_features.csv'))
    rs = rs[rs.official == 1].reset_index(drop=True)
    # Group CV folds by song, not by file: packs hold many songs and a song can ship in several packs.
    rs['song'] = rs.artist.str.lower() + '|' + rs.title.str.lower()
    ss = pd.read_csv(W('ss_rs_features.csv'))
    ss = ss[(ss.n_onsets >= 30) & ss.ss_diff.notna()].reset_index(drop=True)
    ss['song'] = 'ss' + ss.songId.astype(str)
    cuts = np.quantile(rs.y_hard, [0.10, 0.35, 0.65, 0.90])
    lvl = lambda v: np.digitize(v, cuts)
    # The training set sizes go into the header comment, not the model object: the object is part of the
    # public Light bundle, comments are not (game ADR 0117).
    out, trained = {'version': 1, 'models': {}}, {}
    report = [f'level cuts (Rocksmith SongDiffHard quantiles 10/35/65/90 %): {np.round(cuts, 3).tolist()}']

    for kind in ('guitar', 'bass'):
        spec = dict(STRING_FEATS)
        a = rs[rs.kind == kind].reset_index(drop=True)
        b = ss[ss.kind == kind].reset_index(drop=True)
        b['y'] = quantile_map(b.ss_diff.values, a.y_hard.values)
        Xa, Xb, ya, yb = transform(a, spec), transform(b, spec), a.y_hard.values, b.y.values
        pa, pb = np.zeros(len(a)), np.zeros(len(b))
        for (tra, tea), (trb, teb) in zip(GroupKFold(5).split(Xa, ya, a.song), GroupKFold(5).split(Xb, yb, b.song)):
            mdl = fit(np.vstack([Xa[tra], Xb[trb]]), np.r_[ya[tra], yb[trb]],
                      np.r_[np.ones(len(tra)), np.full(len(trb), SS_WEIGHT)], ALPHA_STRING)
            pa[tea], pb[teb] = predict(mdl, Xa[tea]), predict(mdl, Xb[teb])
        cal = calibration(np.r_[pa, pb], np.r_[ya, yb])
        ca = cal[0] + cal[1] * pa
        la, lp = lvl(ya), lvl(ca)
        report.append(
            f'{kind}: Rocksmith 5-fold CV (grouped by song) Spearman {spearmanr(ca, ya).statistic:.3f}, MAE {np.abs(ca - ya).mean():.3f}, '
            f'level exact {np.mean(la == lp):.0%}, within 1 level {np.mean(abs(la - lp) <= 1):.0%} (n={len(a)}); '
            f'Songsterr held-out Spearman {spearmanr(pb, b.ss_diff).statistic:.3f} (n={len(b)})')
        X = np.vstack([Xa, Xb])
        model = fit(X, np.r_[ya, yb], np.r_[np.ones(len(a)), np.full(len(b), SS_WEIGHT)], ALPHA_STRING)
        out['models'][kind] = export(spec, model, cal, cuts, Xa)
        trained[kind] = {'rocksmith': len(a), 'songsterr': len(b)}
        shares = {}
        for f in out['models'][kind]['features']:
            shares[f['dimension']] = shares.get(f['dimension'], 0) + f['weight']
        tot = sum(shares.values())
        report.append(f'{kind}: weight share ' + ', '.join(f'{k} {v / tot:.0%}' for k, v in sorted(shares.items(), key=lambda x: -x[1])))

    pn = pd.read_csv(W('ss_piano_features.csv')).sort_values('n_onsets', ascending=False).drop_duplicates('qkey').reset_index(drop=True)
    centres = np.r_[cuts[0] - 0.06, (cuts[:-1] + cuts[1:]) / 2, cuts[-1] + 0.08]
    yp, Xp = centres[pn.label.astype(int).values], transform(pn, PIANO_FEATS)
    pp = np.zeros(len(pn))
    for tr, te in LeaveOneOut().split(Xp):
        pp[te] = predict(fit(Xp[tr], yp[tr], np.ones(len(tr)), ALPHA_PIANO), Xp[te])
    cal = calibration(pp, yp)
    lp = lvl(cal[0] + cal[1] * pp)
    report.append(f'piano: leave-one-out Spearman {spearmanr(pp, pn.label).statistic:.3f}, level exact {np.mean(lp == pn.label):.0%}, '
                  f'within 1 level {np.mean(abs(lp - pn.label) <= 1):.0%} (n={len(pn)} anchor pieces)')
    model = fit(Xp, yp, np.ones(len(pn)), ALPHA_PIANO)
    out['models']['piano'] = export(PIANO_FEATS, model, cal, cuts, Xp)
    trained['piano'] = {'anchors': len(pn)}
    pn['level'] = lvl(cal[0] + cal[1] * predict(model, Xp))
    report.append('piano anchors (label -> fitted level): ' + '; '.join(
        f'{r.title[:28]} {int(r.label)}->{int(r.level)}' for r in pn.sort_values('label').itertuples()))

    header = ('// Generated by tools/difficulty/train.py - do not edit by hand. Retrain instead (tools/difficulty/README.md).\n')
    # Not into the file, which is public: what it was trained on and how well it does go to docs/reference/difficulty-estimation.md.
    print(f'Trained on: {json.dumps(trained)}')
    with open(args.out, 'w', encoding='utf8', newline='\n') as fh:
        fh.write(header + 'const DIFFICULTY_MODEL = ' + json.dumps(out, indent=2) + ';\n\nexport default DIFFICULTY_MODEL;\n')
    print('\n'.join(report))
    print('wrote', os.path.abspath(args.out))


if __name__ == '__main__':
    main()
