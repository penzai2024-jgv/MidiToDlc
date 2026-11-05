/// Prepara el audio: lo pasa a WAV (acepta mp3, ogg, flac, wav) y le añade silencio al inicio y al final.
module MidiToDlc.AudioPrep

open System
open System.IO
open NAudio.Wave
open NAudio.Wave.SampleProviders
open Rocksmith2014.Audio

let private openSamples (path: string) : IDisposable * ISampleProvider * TimeSpan =
    match Path.GetExtension(path).ToLowerInvariant() with
    | ".mp3" ->
        let builder = Mp3FileReaderBase.FrameDecompressorBuilder(fun wf -> new NLayer.NAudioSupport.Mp3FrameDecompressor(wf) :> IMp3FrameDecompressor)
        let reader = new Mp3FileReaderBase(path, builder)
        reader :> IDisposable, reader.ToSampleProvider(), reader.TotalTime
    | ".wav" | ".ogg" | ".flac" ->
        let reader = AudioReader.Create(path)
        reader :> IDisposable, reader.SampleProvider, reader.Stream.TotalTime
    | ext ->
        failwith $"Formato de audio no soportado: %s{ext}. Usa mp3, wav, ogg o flac."

/// Duración del audio en milisegundos.
let lengthMs (path: string) =
    let reader, _, total = openSamples path
    use _ = reader
    total.TotalMilliseconds

/// Escribe el audio como WAV de 16 bits con padMs de silencio al principio y tailMs al final.
let toWav (source: string) (target: string) (padMs: float) (tailMs: float) =
    let reader, samples, total = openSamples source
    use _ = reader

    let provider =
        OffsetSampleProvider(samples, DelayBy = TimeSpan.FromMilliseconds(padMs), LeadOut = TimeSpan.FromMilliseconds(tailMs))

    WaveFileWriter.CreateWaveFile16(target, provider)
    total.TotalMilliseconds + padMs + tailMs
