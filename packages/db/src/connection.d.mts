import type { PoolConfig } from 'pg'
export function connectionOptions(value: string | undefined, variable?: string): PoolConfig
