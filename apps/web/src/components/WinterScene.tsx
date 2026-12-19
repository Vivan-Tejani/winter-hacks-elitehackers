import styles from './WinterScene.module.css';

/** Keep the landscape decorative and outside the reading and tab order. */
export function WinterScene({ muted = false }: { muted?: boolean }) {
  return (
    <div className={muted ? styles.muted : styles.scene} aria-hidden="true">
      <div className={styles.mist} />
    </div>
  );
}
