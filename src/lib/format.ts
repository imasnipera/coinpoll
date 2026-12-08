export function formatCoins(value: string | bigint | number | null | undefined): string {
  if (value === null || value === undefined) return '0';
  let str = typeof value === 'bigint' ? value.toString() : String(value).replace(/,/g, '').trim();
  if (!/^-?\d+$/.test(str)) return '0';
  const negative = str.startsWith('-');
  if (negative) str = str.slice(1);
  const formatted = str.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return negative ? `-${formatted}` : formatted;
}

export function formatCompactCoins(value: string | bigint | number | null | undefined): string {
  try {
    if (value === null || value === undefined) return '0';
    let num: bigint;
    if (typeof value === 'bigint') {
      num = value;
    } else if (typeof value === 'number') {
      if (!Number.isFinite(value)) return '0';
      num = BigInt(Math.trunc(value));
    } else {
      const cleaned = value.replace(/,/g, '').trim().split('.')[0] || '0';
      if (!/^-?\d+$/.test(cleaned)) return '0';
      num = BigInt(cleaned);
    }

    const abs = num < 0n ? -num : num;
    const sign = num < 0n ? '-' : '';
    const tiers: Array<{ unit: bigint; tenth: bigint; suffix: string }> = [
      { unit: 1_000_000_000_000_000_000n, tenth: 100_000_000_000_000_000n, suffix: 'Qi' },
      { unit: 1_000_000_000_000_000n, tenth: 100_000_000_000_000n, suffix: 'Qa' },
      { unit: 1_000_000_000_000n, tenth: 100_000_000_000n, suffix: 'T' },
      { unit: 1_000_000_000n, tenth: 100_000_000n, suffix: 'B' },
      { unit: 1_000_000n, tenth: 100_000n, suffix: 'M' },
      { unit: 1_000n, tenth: 100n, suffix: 'K' },
    ];
    for (const tier of tiers) {
      if (abs >= tier.unit) {
        const whole = abs / tier.unit;
        const frac = (abs % tier.unit) / tier.tenth;
        return `${sign}${whole.toString()}${frac > 0n ? `.${frac.toString()}` : ''}${tier.suffix}`;
      }
    }
    return formatCoins(num);
  } catch {
    return '0';
  }
}

export function calculateTaxBigInt(amountStr: string): {
  valid: boolean;
  amount: bigint;
  tax: bigint;
  received: bigint;
} {
  const cleaned = amountStr.replace(/,/g, '').trim();
  if (!/^\d+$/.test(cleaned)) {
    return { valid: false, amount: 0n, tax: 0n, received: 0n };
  }
  const amount = BigInt(cleaned);
  if (amount < 2n) {
    return { valid: false, amount, tax: 0n, received: 0n };
  }
  const tax = (amount * 3n + 999n) / 1000n;
  const received = amount - tax;
  return { valid: received > 0n, amount, tax, received };
}

export function formatTimeRemaining(isoDate: string): string {
  const target = new Date(isoDate).getTime();
  const diff = target - Date.now();
  if (diff <= 0) return 'Ended';

  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `${mins}m left`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ${mins % 60}m left`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h left`;
}

export function formatShortDate(isoDate: string): string {
  return new Date(isoDate).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatDateTime(isoDate: string): string {
  return new Date(isoDate).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}
