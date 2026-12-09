/** Every factor-th sample, no low-pass filter: the same audio the speech services get. Mono 16-bit PCM. */
export function downsamplePcm16(samples: Int16Array, fromRate: number, toRate: number): Int16Array {
    if (fromRate === toRate) return samples;
    const factor = fromRate / toRate;
    const out = new Int16Array(Math.floor(samples.length / factor));
    for (let i = 0; i < out.length; i++) out[i] = samples[Math.floor(i * factor)];
    return out;
}
