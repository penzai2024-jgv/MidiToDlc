"""Imagen de calor de una pista (como la vista espectral de un editor de audio), con una fila por semitono
para compararla con las notas del MIDI en el editor.

Uso: python espectro.py <audio> <salida.heat>
Formato de salida: "HEAT", uint16 filas, uint8 tono MIDI de la fila de abajo, uint8 0,
float32 segundos por columna, uint32 columnas; después columnas×filas bytes (0–255), columna por columna.
La última línea de la salida es un JSON con el resultado (la lee MidiToDlc).
"""

import json
import struct
import sys
import warnings

import numpy as np

SAMPLE_RATE = 22050
HOP = 512                # ~23 ms por columna
LOW_PITCH = 24           # Do 1: por debajo del Si grave de un bajo de 5 cuerdas
ROWS = 72                # hasta Do 7, de sobra para guitarra
BINS_PER_SEMITONE = 3    # más fino al calcular; se juntan en una fila por semitono
RANGE_DB = 60.0          # lo que está 60 dB por debajo del máximo se ve negro


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    warnings.filterwarnings("ignore")
    if len(sys.argv) < 3:
        raise ValueError("uso: espectro.py <audio> <salida.heat>")
    import librosa

    print("PROGRESO: Leyendo la pista...", flush=True)
    audio, _ = librosa.load(sys.argv[1], sr=SAMPLE_RATE, mono=True)
    print("PROGRESO: Calculando la imagen de calor...", flush=True)
    cqt = np.abs(librosa.cqt(audio, sr=SAMPLE_RATE, hop_length=HOP, fmin=librosa.midi_to_hz(LOW_PITCH - 1 / 3),
                             n_bins=ROWS * BINS_PER_SEMITONE, bins_per_octave=12 * BINS_PER_SEMITONE))
    rows = cqt.reshape(ROWS, BINS_PER_SEMITONE, -1).max(axis=1)
    db = librosa.amplitude_to_db(rows, ref=np.max)
    level = np.clip((db + RANGE_DB) / RANGE_DB, 0, 1)
    data = np.round(level * 255).astype(np.uint8).T   # columna por columna
    hop_s = HOP / SAMPLE_RATE

    with open(sys.argv[2], "wb") as f:
        f.write(b"HEAT")
        f.write(struct.pack("<HBBfI", ROWS, LOW_PITCH, 0, hop_s, data.shape[0]))
        f.write(data.tobytes())
    print(json.dumps({"path": sys.argv[2], "columns": int(data.shape[0]), "rows": ROWS}), flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # el mensaje lo muestra MidiToDlc
        print(json.dumps({"error": f"{type(e).__name__}: {e}"}, ensure_ascii=False), flush=True)
        sys.exit(1)
