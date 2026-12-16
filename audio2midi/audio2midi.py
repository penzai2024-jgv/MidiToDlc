"""Genera un MIDI de guitarra y bajo a partir del audio de una canción.

1. Separa la guitarra y el bajo con Demucs (modelo htdemucs_6s).
2. Transcribe cada pista a notas con Basic Pitch (Spotify).
3. Detecta el pulso del audio con librosa y lo escribe como mapa de tempo,
   para que los compases de Rocksmith caigan sobre la música.

Uso: python audio2midi.py <audio> <carpeta_salida> [--stems guitar,bass]
La última línea de la salida es un JSON con el resultado (la lee MidiToDlc).
"""

import argparse
import json
import os
import sys

import numpy as np

TPQ = 480
SAMPLE_RATE = 44100

# Rango de frecuencias, umbrales de Basic Pitch y filtros de limpieza por instrumento.
# Ajustados comparando con una transcripción hecha a mano (Quieren dinero, Los Prisioneros):
# el bajo usa un umbral de ataque más sensible para no perder notas repetidas, y la guitarra
# uno más estricto y máximo 3 notas a la vez para no llenarse de armónicos.
STEM_SETTINGS = {
    "guitar": {"min_hz": 70.0, "max_hz": 1400.0, "onset": 0.6, "frame": 0.4, "min_amp": 0.4,
               "min_len": 0.06, "max_poly": 3, "name": "Guitarra", "program": 29, "channel": 0},
    "bass": {"min_hz": 30.0, "max_hz": 400.0, "onset": 0.35, "frame": 0.3, "min_amp": 0.25,
             "min_len": 0.06, "max_poly": 1, "name": "Bajo", "program": 33, "channel": 1},
    # La voz es una sola línea: del Do grave de un bajo cantante al Do agudo de una soprano
    "vocals": {"min_hz": 65.0, "max_hz": 1100.0, "onset": 0.5, "frame": 0.3, "min_amp": 0.3,
               "min_len": 0.08, "max_poly": 1, "name": "Voz", "program": 53, "channel": 2},
}


# Por debajo de este nivel (RMS) una pista separada se considera vacía y no se guarda
SILENT_RMS = 0.002
OGG_BLOCK = 32768   # muestras por escritura al guardar en OGG

# Basic Pitch no mira el volumen: en los silencios de una pista separada saca notas del resto que
# se filtra de otros instrumentos (en Presencia, ~180 notas de bajo con la pista a −40 dB o menos).
# Una nota queda solo si durante ella la pista suena a menos de GATE_DB de su parte fuerte.
GATE_DB = 30.0
# Unir pedazos de una nota sostenida: hueco máximo, y lo que cuenta como ataque nuevo (fuerza de
# ataque relativa al percentil 95, o subida de volumen). Medido con el bajo de Presencia.
JOIN_GAP_S = 0.06
JOIN_ONSET = 0.7
JOIN_LOUDER = 1.3
# Del Si grave de un bajo de 5 cuerdas (23; también cubre Drop D) al traste 24 de la cuerda Sol (67).
# La afinación real la ajusta FretAssigner al digitar.
BASS_LOWEST, BASS_HIGHEST = 23, 67
OCTAVE_GLITCH_S = 0.2   # solo las notas cortas pueden ser un armónico mal oído
BLIP_S = 0.09           # más corta que una semicorchea a 150 BPM: no es una nota que se toque aparte
# Medido con Presencia: las notas de Basic Pitch quedaban ~27 ms antes que el ataque, en bajo y guitarra
ONSET_DELAY_S = 0.027
# desfase.py lo busca para no medir un MIDI que ya está en el tiempo del audio
FROM_AUDIO_MARK = "MidiToDlc: generado desde el audio"
GATE_FRAME_S = 0.05
GATE_LOUD_PERCENTILE = 99   # la "parte fuerte": robusta a un golpe suelto


# Batería: cada golpe de la pista separada se clasifica una sola vez por cómo suena en cada banda,
# como nota de batería General MIDI (canal 10): bombo en los graves, caja en los medios, platillo en los agudos.
# El ataque de la caja (y el clic del bombo) también suena en los agudos: solo es platillo si los agudos mandan.
DRUM_BANDS = [   # (nombre, Hz desde, Hz hasta, nota GM)
    ("bombo", 30.0, 150.0, 36),
    ("caja", 180.0, 2500.0, 38),
    ("platillo", 6000.0, 14000.0, 42),
]
DRUM_HIT_S = 0.12        # lo que dura cada golpe en el MIDI
DRUM_MIN_GAP_S = 0.07    # dos golpes no van más pegados que esto (fusas a 200 BPM)
DRUM_GATE_DB = 35.0      # un golpe tiene que sonar a menos de esto de la parte fuerte de la pista
DRUM_ONSET_DELTA = 0.07  # qué tanto tiene que destacar el ataque (curva normalizada a su parte fuerte)
DRUM_PEAK_FRAMES = 4     # el golpe se mide en su punto más fuerte, poco después del ataque
DRUM_BAND_DB = 9.0       # una banda suena en el golpe si está a menos de esto de su parte fuerte
DRUM_BOTH_DB = 4.0       # bombo y caja juntos solo si los dos están así de cerca de lo suyo
DRUM_HAT_OVER_DB = 3.0   # el platillo tiene que superar a la caja por esto (si no, es el ataque de la caja)
DRUM_VEL_TOP = 118       # el golpe más fuerte; los demás bajan según cuánto más suaves suenan
DRUM_VEL_PER_DB = 3.0
DRUM_VEL_MIN = 35


def drum_velocity(rel_db):
    """Fuerza MIDI de un golpe que suena rel_db por debajo de la parte fuerte de su banda."""
    return int(max(DRUM_VEL_MIN, min(DRUM_VEL_TOP, round(DRUM_VEL_TOP + rel_db * DRUM_VEL_PER_DB))))


def classify_drum_hit(rel):
    """Qué tambores suenan en un golpe, según (bombo, caja, platillo) en dB respecto de la parte fuerte de cada banda.
    Devuelve [(nota_gm, dB)]; vacío si ninguna banda suena."""
    low, mid, high = rel
    kick, snare, hat = (b[3] for b in DRUM_BANDS)
    drums = []
    if max(low, mid) > -DRUM_BAND_DB:
        if low >= mid or (low > -DRUM_BOTH_DB and mid > -DRUM_BOTH_DB):
            drums.append((kick, low))
        if mid > low or (low > -DRUM_BOTH_DB and mid > -DRUM_BOTH_DB):
            drums.append((snare, mid))
    if high > -DRUM_BAND_DB and high > mid + DRUM_HAT_OVER_DB:
        drums.append((hat, high))
    return drums


def drum_hits(path):
    """Golpes de una pista de batería separada: lista de [inicio_s, duración_s, nota_gm, fuerza 1-127]."""
    import librosa
    audio, sr = librosa.load(path, sr=22050, mono=True)
    hop = 256
    spec = np.abs(librosa.stft(audio, n_fft=2048, hop_length=hop))
    freqs = librosa.fft_frequencies(sr=sr, n_fft=2048)
    levels = []
    for _, lo, hi, _ in DRUM_BANDS:
        band = spec[(freqs >= lo) & (freqs < hi)]
        level = 20 * np.log10(np.sqrt(np.mean(band ** 2, axis=0)) + 1e-9)
        levels.append(level - np.percentile(level, GATE_LOUD_PERCENTILE))
    total = 20 * np.log10(np.sqrt(np.mean(spec ** 2, axis=0)) + 1e-9)
    floor = np.percentile(total, GATE_LOUD_PERCENTILE) - DRUM_GATE_DB

    env = librosa.onset.onset_strength(S=librosa.amplitude_to_db(spec, ref=np.max), sr=sr, hop_length=hop)
    env = env / (np.percentile(env, GATE_LOUD_PERCENTILE) + 1e-9)
    frames = librosa.util.peak_pick(env, pre_max=3, post_max=3, pre_avg=8, post_avg=8, delta=DRUM_ONSET_DELTA,
                                    wait=max(1, int(DRUM_MIN_GAP_S * sr / hop)))
    hits = []
    last = len(total) - 1
    for f in frames:
        span = slice(f, min(last, f + DRUM_PEAK_FRAMES) + 1)
        if total[span].max() < floor:
            continue
        rel = [float(level[span].max()) for level in levels]
        t = round(float(librosa.frames_to_time(f, sr=sr, hop_length=hop)), 3)
        for note, db in classify_drum_hit(rel):
            hits.append([t, DRUM_HIT_S, note, drum_velocity(db)])
    for name, _, _, note in DRUM_BANDS:
        progress(f"Batería: {sum(1 for h in hits if h[2] == note)} golpes de {name}.")
    return hits


def progress(msg):
    print(f"PROGRESO: {msg}", flush=True)


def load_audio(path):
    import librosa
    audio, _ = librosa.load(path, sr=SAMPLE_RATE, mono=False)
    if audio.ndim == 1:
        audio = np.stack([audio, audio])
    return audio.astype(np.float32)


def write_ogg(path, data, samplerate):
    import soundfile as sf
    # libsndfile se cae si recibe la canción entera de una vez en OGG: se escribe por partes
    with sf.SoundFile(path, "w", samplerate, data.shape[1], format="OGG", subtype="VORBIS") as f:
        for i in range(0, len(data), OGG_BLOCK):
            f.write(data[i:i + OGG_BLOCK])


def separate(audio, out_dir, wanted, ext="wav", play_dir=None):
    """Separa las pistas con Demucs y guarda las pedidas como WAV (u OGG, que ocupa unas 10 veces menos).
    Con play_dir, además guarda ahí todas las que suenan en OGG, para tocar la canción con ellas."""
    import soundfile as sf
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    progress("Cargando el modelo de separación (la primera vez se descarga, unos 80 MB)...")
    model = get_model("htdemucs_6s")
    model.eval()

    wav = torch.from_numpy(audio)
    ref = wav.mean(0)
    mean, std = ref.mean(), ref.std() + 1e-8
    wav = (wav - mean) / std

    progress("Separando las pistas (tarda unos minutos)..." if wanted == "all" else "Separando guitarra y bajo (tarda unos minutos)...")
    torch.set_num_threads(max(1, os.cpu_count() or 1))
    with torch.no_grad():
        sources = apply_model(model, wav[None], device="cpu", shifts=1, split=True, overlap=0.25, progress=False)[0]
    sources = sources * std + mean

    paths = {}
    if play_dir:
        os.makedirs(play_dir, exist_ok=True)
        for old in os.listdir(play_dir):   # las de una separación anterior de otro audio
            os.remove(os.path.join(play_dir, old))
    for name, src in zip(model.sources, sources):
        data = src.numpy().T
        # Una pista casi muda (por ejemplo, el piano en una canción sin piano) no sirve de nada
        silent = float(np.sqrt(np.mean(data ** 2))) < SILENT_RMS
        if play_dir and not silent:
            progress(f"Guardando la pista {name} para tocar la canción...")
            write_ogg(os.path.join(play_dir, f"{name}.ogg"), data, model.samplerate)
        if wanted == "all" or name in wanted:
            if wanted == "all" and silent:
                continue
            path = os.path.join(out_dir, f"{name}.{ext}")
            if ext == "ogg":
                write_ogg(path, data, model.samplerate)
            else:
                sf.write(path, data, model.samplerate)
            paths[name] = path
    return paths


def transcribe(stem, path):
    """Convierte una pista separada en notas: lista de (inicio_s, fin_s, tono_midi, amplitud)."""
    from basic_pitch import ICASSP_2022_MODEL_PATH
    from basic_pitch.inference import predict

    cfg = STEM_SETTINGS[stem]
    _, _, events = predict(
        path,
        ICASSP_2022_MODEL_PATH,
        onset_threshold=cfg["onset"],
        frame_threshold=cfg["frame"],
        minimum_note_length=cfg["min_len"] * 1000,
        minimum_frequency=cfg["min_hz"],
        maximum_frequency=cfg["max_hz"],
        multiple_pitch_bends=False,
        melodia_trick=True,
    )
    notes = [(float(s), float(e), int(p), float(a)) for s, e, p, a, *_ in events
             if a >= cfg["min_amp"] and e - s >= cfg["min_len"]]
    notes = gate_by_level(notes, path)
    notes.sort(key=lambda n: (n[0], n[2]))
    notes = limit_polyphony(notes, cfg["max_poly"])
    if stem == "bass":
        notes = playable_bass(notes)
    # Después de corregir octavas: una nota llevada a su octava puede quedar pegada a su vecina igual
    notes = join_sustained(notes, path)
    # Basic Pitch marca las notas un poco antes de que se oigan; corrido así, el MIDI va sin desfase
    notes = [(s + ONSET_DELAY_S, e + ONSET_DELAY_S, p, a) for s, e, p, a in notes]
    notes.sort(key=lambda n: (n[0], n[2]))
    return notes


def join_sustained(notes, path):
    """Une la misma nota cortada en pedazos: si la siguiente empieza pegada y en el audio no hay un ataque
    nuevo, es la misma nota que sigue sonando (arco de cello, bajo sostenido). Con Presencia, Basic Pitch
    partía así unas 450 notas del bajo; las otras ~175 pegadas sí tenían ataque y eran notas repetidas."""
    import librosa
    audio, sr = librosa.load(path, sr=22050, mono=True)
    hop = 256
    if len(audio) < hop * 8 or not notes:
        return notes
    fps = sr / hop
    onset = librosa.onset.onset_strength(y=audio, sr=sr, hop_length=hop)
    onset = onset / (np.percentile(onset, 95) + 1e-9)
    rms = librosa.feature.rms(y=audio, hop_length=hop)[0]

    def reattacked(t):
        f = int(t * fps)
        if f >= len(onset):
            return True
        strong = onset[max(0, f - 3): f + 4].max() >= JOIN_ONSET
        before = rms[max(0, f - 6): max(1, f - 1)].mean() + 1e-9
        louder = rms[f: f + 6].max() / before >= JOIN_LOUDER
        return strong or louder

    by_pitch = {}
    for n in sorted(notes):
        by_pitch.setdefault(n[2], []).append(n)
    joined = []
    for same in by_pitch.values():
        current = list(same[0])
        for s, e, p, a in same[1:]:
            if s - current[1] <= JOIN_GAP_S and not reattacked(s):
                current[1] = max(current[1], e)
                current[3] = max(current[3], a)
            else:
                joined.append(tuple(current))
                current = [s, e, p, a]
        joined.append(tuple(current))
    if len(joined) < len(notes):
        progress(f"Se unieron {len(notes) - len(joined)} pedazos de notas sostenidas.")
    return joined


def playable_bass(notes):
    """Deja la línea de bajo tocable: dentro del mástil, sin saltos de octava falsos (Basic Pitch a veces
    oye el armónico) y sin notitas sueltas en medio de una nota que sigue. La digitación más cómoda la
    elige después FretAssigner, que minimiza los saltos de la mano."""
    notes = [list(n) for n in sorted(notes)]
    moved = dropped = 0
    for n in notes:
        while n[2] < BASS_LOWEST:
            n[2] += 12; moved += 1
        while n[2] > BASS_HIGHEST:
            n[2] -= 12; moved += 1

    # Una nota corta a una octava (o más) de sus dos vecinas, que cerca de ellas quedaría junto a ellas, es un armónico
    for i in range(1, len(notes) - 1):
        prev, n, nxt = notes[i - 1], notes[i], notes[i + 1]
        if n[1] - n[0] > OCTAVE_GLITCH_S:
            continue
        near = (prev[2] + nxt[2]) / 2
        best = min((n[2] + 12 * k for k in (-2, -1, 1, 2) if BASS_LOWEST <= n[2] + 12 * k <= BASS_HIGHEST),
                   key=lambda p: abs(p - near), default=n[2])
        if abs(n[2] - near) >= 10 and abs(best - near) <= 5:
            n[2] = best; moved += 1

    # Notita entre dos pedazos de la misma nota: es un roce o un error, la nota sigue sonando
    kept = []
    for i, n in enumerate(notes):
        prev = kept[-1] if kept else None
        nxt = notes[i + 1] if i + 1 < len(notes) else None
        if (prev and nxt and n[1] - n[0] < BLIP_S and prev[2] == nxt[2] != n[2]
                and n[0] - prev[1] <= JOIN_GAP_S and nxt[0] - n[1] <= JOIN_GAP_S):
            prev[1] = n[1]; dropped += 1
            continue
        kept.append(n)
    if moved or dropped:
        progress(f"Bajo tocable: {moved} notas llevadas a su octava y {dropped} notitas sueltas quitadas.")
    return [tuple(n) for n in kept]


def gate_by_level(notes, path):
    """Quita las notas que caen donde la pista casi no suena (lo que se filtró de otros instrumentos)."""
    import librosa
    audio, sr = librosa.load(path, sr=22050, mono=True)
    hop = int(sr * GATE_FRAME_S)
    if len(audio) < hop:
        return notes
    frames = audio[: len(audio) // hop * hop].reshape(-1, hop)
    level = 20 * np.log10(np.sqrt(np.mean(frames ** 2, axis=1)) + 1e-9)
    floor = np.percentile(level, GATE_LOUD_PERCENTILE) - GATE_DB

    def sounds(start, end):
        a = int(start / GATE_FRAME_S)
        b = max(a + 1, int(np.ceil(end / GATE_FRAME_S)))
        span = level[a:b]
        return span.size > 0 and span.max() >= floor

    kept = [n for n in notes if sounds(n[0], n[1])]
    if len(kept) < len(notes):
        progress(f"Se quitaron {len(notes) - len(kept)} notas que caían en silencios de la pista.")
    return kept


def limit_polyphony(notes, max_poly, window=0.05):
    """Deja como mucho max_poly notas por ataque; con 1 (bajo) además corta las notas que se pisan."""
    groups = []
    for n in notes:
        if groups and n[0] - groups[-1][0][0] <= window:
            groups[-1].append(n)
        else:
            groups.append([n])

    result = []
    for g in groups:
        g = sorted(g, key=lambda n: -n[3])[:max_poly]
        result.extend(sorted(g, key=lambda n: n[2]))

    if max_poly == 1:
        for i in range(len(result) - 1):
            s, e, p, a = result[i]
            nxt = result[i + 1][0]
            if e > nxt:
                result[i] = (s, max(s + 0.03, nxt - 0.01), p, a)
    return result


def detect_beats(audio, bpm_hint=None):
    """Tiempos de cada pulso (s), empezando en 0 y regulares hacia atrás desde el primer pulso detectado.
    bpm_hint orienta la detección cuando el tempo sale al doble, a la mitad o en 2/3 del real."""
    import librosa
    mono = librosa.to_mono(audio)
    extra = {"start_bpm": bpm_hint, "tightness": 400} if bpm_hint else {}
    tempo, frames = librosa.beat.beat_track(y=mono, sr=SAMPLE_RATE, units="frames", **extra)
    beats = librosa.frames_to_time(frames, sr=SAMPLE_RATE)
    tempo = float(np.atleast_1d(tempo)[0]) or 120.0
    if len(beats) < 2:
        interval = 60.0 / tempo
        length = audio.shape[1] / SAMPLE_RATE
        return list(np.arange(0.0, length + interval, interval)), tempo

    beats = list(beats)
    interval = float(np.median(np.diff(beats[: min(len(beats), 16)])))
    # Completar hacia atrás hasta el inicio del audio
    while beats[0] - interval > 0.0:
        beats.insert(0, beats[0] - interval)
    # El primer pulso debe estar en 0: si el hueco es chico se une al primer pulso, si no es un pulso corto
    if beats[0] > 0.5 * interval:
        beats.insert(0, 0.0)
    else:
        beats[0] = 0.0
    return beats, tempo


def to_ticks(times, beats):
    """Convierte segundos a ticks interpolando sobre la rejilla de pulsos (TPQ ticks por pulso)."""
    beat_ticks = np.arange(len(beats)) * TPQ
    times = np.asarray(times, dtype=float)
    ticks = np.interp(times, beats, beat_ticks)
    last_interval = beats[-1] - beats[-2]
    after = times > beats[-1]
    ticks[after] = beat_ticks[-1] + (times[after] - beats[-1]) / last_interval * TPQ
    return np.round(ticks).astype(int)


def write_midi(path, beats, tracks):
    import mido

    mid = mido.MidiFile(ticks_per_beat=TPQ)
    meta = mido.MidiTrack()
    mid.tracks.append(meta)
    meta.append(mido.MetaMessage("track_name", name="Tempo", time=0))
    meta.append(mido.MetaMessage("text", text=FROM_AUDIO_MARK, time=0))

    # Compás: 4/4, con un compás corto al principio para que la primera nota caiga en un tiempo fuerte
    all_starts = [n[0] for notes in tracks.values() for n in notes]
    first_beat = int(np.searchsorted(beats, min(all_starts) - 0.05)) if all_starts else 0
    pickup = first_beat % 4

    events = []  # (tick, orden, mensaje)
    if pickup:
        events.append((0, 0, mido.MetaMessage("time_signature", numerator=pickup, denominator=4)))
        events.append((pickup * TPQ, 0, mido.MetaMessage("time_signature", numerator=4, denominator=4)))
    else:
        events.append((0, 0, mido.MetaMessage("time_signature", numerator=4, denominator=4)))
    for i in range(len(beats) - 1):
        us = int(round((beats[i + 1] - beats[i]) * 1_000_000))
        events.append((i * TPQ, 1, mido.MetaMessage("set_tempo", tempo=max(1, min(us, 16_777_215)))))
    write_events(meta, events)

    for stem, notes in tracks.items():
        cfg = STEM_SETTINGS[stem]
        track = mido.MidiTrack()
        mid.tracks.append(track)
        ch = cfg["channel"]
        starts = to_ticks([n[0] for n in notes], beats) if notes else []
        ends = to_ticks([n[1] for n in notes], beats) if notes else []
        events = [(0, 0, mido.MetaMessage("track_name", name=cfg["name"])),
                  (0, 1, mido.Message("program_change", program=cfg["program"], channel=ch))]
        for (s, e, p, a), ts, te in zip(notes, starts, ends):
            vel = int(max(30, min(127, a * 127)))
            events.append((int(ts), 3, mido.Message("note_on", note=p, velocity=vel, channel=ch)))
            events.append((int(max(te, ts + 1)), 2, mido.Message("note_off", note=p, velocity=0, channel=ch)))
        write_events(track, events)

    mid.save(path)


def write_events(track, events):
    import mido
    events.sort(key=lambda x: (x[0], x[1]))
    now = 0
    for tick, _, msg in events:
        track.append(msg.copy(time=tick - now))
        now = tick
    track.append(mido.MetaMessage("end_of_track", time=0))


def main():
    # MidiToDlc lee la salida como UTF-8 (python -I ignora PYTHONIOENCODING)
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("audio")
    parser.add_argument("out_dir")
    parser.add_argument("--stems", default="guitar,bass")
    parser.add_argument("--bpm", type=float, default=None, help="tempo aproximado de la canción (opcional)")
    parser.add_argument("--separate-only", action="store_true",
                        help="solo separa todas las pistas (voz, batería, bajo, guitarra, piano, otros) en OGG")
    parser.add_argument("--separate-first", action="store_true",
                        help="solo separa las pistas de --stems en WAV, para escucharlas antes de pasarlas a notas")
    parser.add_argument("--guitar", help="pista de guitarra ya separada: se usa en vez de separar")
    parser.add_argument("--bass", help="pista de bajo ya separada: se usa en vez de separar")
    parser.add_argument("--drums", action="store_true",
                        help="pasa a golpes la pista de batería ya separada que viene en <audio>")
    parser.add_argument("--voice", action="store_true",
                        help="pasa a notas la pista de voz ya separada que viene en <audio> (sin MIDI ni pulso)")
    args = parser.parse_args()

    if args.drums:
        if not os.path.isfile(args.audio):
            raise FileNotFoundError(f"No se encontró la pista de batería {args.audio}")
        progress("Pasando la batería a golpes...")
        print(json.dumps({"notes": drum_hits(args.audio)}), flush=True)
        return

    if args.voice:
        if not os.path.isfile(args.audio):
            raise FileNotFoundError(f"No se encontró la pista de voz {args.audio}")
        progress("Pasando la voz a notas...")
        notes = transcribe("vocals", args.audio)
        # En segundos del audio: [inicio, duración, tono, fuerza 1-127]
        out = [[round(s, 3), round(e - s, 3), p, int(max(30, min(127, a * 127)))] for s, e, p, a in notes]
        print(json.dumps({"notes": out}), flush=True)
        return

    if args.separate_only:
        os.makedirs(args.out_dir, exist_ok=True)
        progress("Leyendo el audio...")
        stems = separate(load_audio(args.audio), args.out_dir, "all", ext="ogg")
        print(json.dumps({"stems": stems}, ensure_ascii=False), flush=True)
        return

    wanted = [s for s in args.stems.split(",") if s in STEM_SETTINGS]
    os.makedirs(args.out_dir, exist_ok=True)

    progress("Leyendo el audio...")
    audio = load_audio(args.audio)

    if args.separate_first:
        stems = separate(audio, args.out_dir, wanted, play_dir=os.path.join(args.out_dir, "stems"))
        print(json.dumps({"stems": stems}, ensure_ascii=False), flush=True)
        return

    # Con pistas ya separadas (por esta app o por Moises, StemKit…) no se vuelve a separar:
    # se transcriben solo esas, y el pulso se sigue sacando de la canción completa
    given = {s: p for s, p in (("guitar", args.guitar), ("bass", args.bass)) if p}
    if given:
        missing = [p for p in given.values() if not os.path.isfile(p)]
        if missing:
            raise FileNotFoundError(f"No se encontró la pista {missing[0]}")
        wanted, stems = list(given), given
    else:
        stems = separate(audio, args.out_dir, wanted, play_dir=os.path.join(args.out_dir, "stems"))

    tracks = {}
    for stem in wanted:
        progress(f"Transcribiendo {STEM_SETTINGS[stem]['name'].lower()} a notas...")
        tracks[stem] = transcribe(stem, stems[stem])

    progress("Detectando el pulso de la canción...")
    beats, tempo = detect_beats(audio, args.bpm)

    base = os.path.splitext(os.path.basename(args.audio))[0]
    midi_path = os.path.join(args.out_dir, f"{base}_auto.mid")
    write_midi(midi_path, beats, tracks)
    progress(f"MIDI generado: {midi_path}")

    print(json.dumps({
        "midi": midi_path,
        "stems": stems,
        "tempo": round(tempo, 1),
        "notes": {k: len(v) for k, v in tracks.items()},
    }, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # el mensaje lo muestra MidiToDlc
        print(json.dumps({"error": f"{type(e).__name__}: {e}"}, ensure_ascii=False), flush=True)
        sys.exit(1)
