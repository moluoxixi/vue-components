/** One item in the inventory. */
export interface Item {
  id: number
}

/** Reusable visual preferences. */
export interface Preferences {
  /** Presentation mode. */
  mode?: 'compact' | 'full'
}

export interface CardProps<T extends Item> extends Preferences {
  /** Item to display. */
  item: T
  trail?: Trail
}

export interface Trail {
  next?: TrailLink
}

export interface TrailLink {
  previous?: Trail
}

export interface Selection<T extends Item> { item: T, source: 'keyboard' | 'pointer' }
