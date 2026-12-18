import styles from './Snow.module.css';

/** Slow snowfall behind the content. Decorative; the footer has a switch to pause it. */
export function Snow() {
  return <div className={styles.snow} aria-hidden="true" />;
}
