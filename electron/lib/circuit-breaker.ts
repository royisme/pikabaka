export interface CircuitBreakerConfig {
  failureThreshold: number;
  baseCooldownMs: number;
  maxCooldownMs: number;
  /** Only one probe runs at a time after the cooldown. */
  probeGating?: boolean;
  onOpen?: (cooldownMs: number) => void;
}

/**
 * Opens after consecutive failures on one provider+model target and backs off with a cooldown
 * that doubles on each failed probe. A target change clears it.
 */
export class CircuitBreaker {
  private targetKey = '';
  private failures = 0;
  private cooldownUntil = 0;
  private probingUntil = 0;

  constructor(
    private readonly config: CircuitBreakerConfig,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private syncTarget(targetKey: string): void {
    if (targetKey === this.targetKey) return;
    this.reset();
    this.targetKey = targetKey;
  }

  private isOpen(): boolean {
    return this.failures >= this.config.failureThreshold;
  }

  allow(targetKey: string): boolean {
    this.syncTarget(targetKey);
    if (!this.isOpen()) return true;
    const current = this.now();
    if (current < this.cooldownUntil) return false;
    return !this.config.probeGating || current >= this.probingUntil;
  }

  startProbe(targetKey: string, timeoutMs = 0): void {
    this.syncTarget(targetKey);
    if (this.config.probeGating && this.isOpen()) this.probingUntil = this.now() + timeoutMs + 2000;
  }

  recordSuccess(targetKey: string): void {
    this.syncTarget(targetKey);
    this.failures = 0;
    this.cooldownUntil = 0;
    this.probingUntil = 0;
  }

  recordFailure(targetKey: string): number {
    this.syncTarget(targetKey);
    const current = this.now();
    // Requests sent before the breaker opened fail together; only a probe after cooldown may escalate.
    if (this.isOpen() && current < this.cooldownUntil) return 0;
    this.probingUntil = 0;
    this.failures += 1;
    if (this.failures < this.config.failureThreshold) return 0;
    const exponent = Math.min(4, this.failures - this.config.failureThreshold);
    const cooldownMs = Math.min(this.config.maxCooldownMs, this.config.baseCooldownMs * (2 ** exponent));
    this.cooldownUntil = current + cooldownMs;
    this.config.onOpen?.(cooldownMs);
    return cooldownMs;
  }

  reset(): void {
    this.targetKey = '';
    this.failures = 0;
    this.cooldownUntil = 0;
    this.probingUntil = 0;
  }
}
