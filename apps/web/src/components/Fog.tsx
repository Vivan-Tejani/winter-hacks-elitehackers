import styles from './Fog.module.css';

/** Slow banks of fog behind the content. Decorative; the footer has a switch to pause them. */
export function Fog() {
  return <div className={styles.fog} aria-hidden="true" />;
}
