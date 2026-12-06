"""Mide cuánto hay que desplazar las notas de un MIDI para que coincidan con un audio.

1. Estimación gruesa: compara la armonía del MIDI y del audio (DTW sobre cromagramas)
   y la contrasta con el primer sonido del audio.
2. Ajuste fino: busca, cerca de esa estimación, el desplazamiento en el que más notas
   caen sobre un ataque del audio. Los ataques solos no bastan: la música se repite
   cada corchea y dan picos casi iguales a distancia de una corchea.
3. Revisa la canción por tramos para avisar si un solo número no alcanza.

Uso: python desfase.py <archivo.mid> <audio>
La última línea de la salida es un JSON con el resultado (la lee MidiToDlc).
"""

import json
import sys
import warnings

import numpy as np

SAMPLE_RATE = 22050
COARSE_HOP = 2205
FINE_HOP = 256
# Medio de corchea a unos 115 BPM: más allá, el ajuste fino saltaría a la corchea vecina
FINE_RANGE_S = 0.13
ANCHOR_AGREEMENT_S = 0.5
SECTION_S = 30.0
# La curva de ataques marca su pico unos 60 ms después de que empieza la nota. Medido con
# audio de desfase conocido (el MIDI renderizado, con y sin 5 s de silencio al principio).
ONSET_PEAK_DELAY_S = 0.06
DRIFT_LIMIT_MS = 80.0


def progress(msg):
    print(f"PROGRESO: {msg}", flush=True)


def load_midi(path):
    import pretty_midi
    pm = pretty_midi.PrettyMIDI(path)
    pm.instruments = [i for i in pm.instruments if not i.is_drum and i.notes]
    if not pm.instruments:
        raise ValueError("el MIDI no tiene notas")
    starts = np.array(sorted({round(n.start, 3) for i in pm.instruments for n in i.notes}))
    return pm, starts


def coarse_lag(pm, audio):
    """Mediana de la diferencia MIDI → audio a lo largo de la parte central de la canción."""
    import librosa
    fps = SAMPLE_RATE / COARSE_HOP
    midi_chroma = librosa.util.normalize(np.log1p(pm.get_chroma(fs=fps)) + 1e-6, axis=0)
    harmonic = librosa.effects.harmonic(audio)
    audio_chroma = librosa.feature.chroma_cqt(y=harmonic, sr=SAMPLE_RATE, hop_length=COARSE_HOP)
    audio_chroma = librosa.util.normalize(audio_chroma + 1e-6, axis=0)
    _, path = librosa.sequence.dtw(X=midi_chroma, Y=audio_chroma, metric="cosine", backtrack=True)
    path = path[::-1] / fps
    lags = path[:, 1] - path[:, 0]
    middle = (path[:, 0] > 0.2 * path[-1, 0]) & (path[:, 0] < 0.8 * path[-1, 0])
    return float(np.median(lags[middle]))


def first_sound(audio):
    """Primer ataque del audio después de que empieza a sonar (s)."""
    import librosa
    rms = librosa.feature.rms(y=audio, hop_length=FINE_HOP)[0]
    start = int(np.argmax(rms > rms.max() * 0.02)) * FINE_HOP / SAMPLE_RATE
    onsets = librosa.onset.onset_detect(y=audio, sr=SAMPLE_RATE, hop_length=FINE_HOP, units="time", backtrack=True)
    later = onsets[onsets >= start - 0.05]
    return float(later[0]) if len(later) else start


def onset_envelope(audio):
    import librosa
    env = librosa.onset.onset_strength(y=audio, sr=SAMPLE_RATE, hop_length=FINE_HOP)
    env = np.clip(env / (np.percentile(env, 99) + 1e-9), 0, 1)
    return np.convolve(env, [0.5, 1.0, 0.5], mode="same")


def best_lag(env, times, center, radius=FINE_RANGE_S):
    """Desplazamiento cerca de center en el que más notas caen sobre un ataque."""
    fps = SAMPLE_RATE / FINE_HOP
    lags = np.arange(round((center - radius) * fps), round((center + radius) * fps) + 1) / fps
    frames = np.round((times[:, None] + lags[None, :]) * fps).astype(int)
    inside = (frames >= 0) & (frames < len(env))
    scores = (env[frames.clip(0, len(env) - 1)] * inside).mean(axis=0)
    return float(lags[scores.argmax()]), float(scores.max())


FROM_AUDIO_MARK = "MidiToDlc: generado desde el audio"   # lo escribe audio2midi.py


def generated_from_audio(path):
    import mido
    try:
        midi = mido.MidiFile(path)
    except Exception:
        return False
    return any(msg.type == "text" and msg.text == FROM_AUDIO_MARK for track in midi.tracks for msg in track)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    warnings.filterwarnings("ignore")
    if len(sys.argv) < 3:
        raise ValueError("uso: desfase.py <archivo.mid> <audio>")
    import librosa

    # Un MIDI que audio2midi sacó del audio ya está en su tiempo: medirlo solo puede equivocarse
    # (con Presencia daba 358 ms en vez de ~0 y las notas sonaban como un eco del bajo)
    if generated_from_audio(sys.argv[1]):
        print(json.dumps({"offsetMs": 0, "harmonyMs": 0, "firstSoundMs": 0, "agrees": True, "spreadMs": 0,
                          "sectionCount": 0, "steady": True, "sections": [], "fromAudio": True}, ensure_ascii=False), flush=True)
        return

    progress("Leyendo el MIDI y el audio...")
    pm, starts = load_midi(sys.argv[1])
    audio, _ = librosa.load(sys.argv[2], sr=SAMPLE_RATE, mono=True)

    progress("Comparando la armonía del MIDI con la del audio...")
    harmony = coarse_lag(pm, audio)
    anchor = first_sound(audio) - float(starts[0])
    # El primer sonido es más preciso, pero solo sirve si el audio no tiene una intro que falta en el MIDI.
    # Si no coincide con la armonía, el resultado queda sin confirmar: con pares de MIDI y audio de canciones
    # distintas nunca coincidieron, y con los pares correctos probados siempre.
    agrees = abs(anchor - harmony) <= ANCHOR_AGREEMENT_S
    center = anchor if agrees else harmony

    progress("Ajustando contra los ataques del audio...")
    env = onset_envelope(audio)
    lag, _ = best_lag(env, starts, center + ONSET_PEAK_DELAY_S)

    sections = []
    for t0 in np.arange(0.0, float(starts[-1]), SECTION_S):
        notes = starts[(starts >= t0) & (starts < t0 + SECTION_S)]
        if len(notes) >= 8:
            local, _ = best_lag(env, notes, lag)
            sections.append({"start": round(float(t0), 1), "offsetMs": round((local - ONSET_PEAK_DELAY_S) * 1000)})

    spread = 0.0
    if len(sections) >= 3:
        values = np.array([s["offsetMs"] for s in sections], dtype=float)
        spread = float(np.percentile(values, 80) - np.percentile(values, 20))

    print(json.dumps({
        "offsetMs": round((lag - ONSET_PEAK_DELAY_S) * 1000),
        "harmonyMs": round(harmony * 1000),
        "firstSoundMs": round(anchor * 1000),
        "agrees": bool(agrees),
        "spreadMs": round(spread),
        "sectionCount": len(sections),
        "steady": bool(spread <= DRIFT_LIMIT_MS),
        "sections": sections,
    }, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # el mensaje lo muestra MidiToDlc
        print(json.dumps({"error": f"{type(e).__name__}: {e}"}, ensure_ascii=False), flush=True)
        sys.exit(1)
