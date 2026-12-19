import { useNavigate } from 'react-router-dom';
import styles from './BackButton.module.css';

export function BackButton({
  fallback,
  label = 'Back',
}: {
  fallback?: string;
  label?: string;
}) {
  const navigate = useNavigate();
  // React Router counts entries created within this app, unlike history.length.
  const canGoBack = (window.history.state?.idx ?? 0) > 0;
  if (!canGoBack && !fallback) return null;

  return (
    <button
      type="button"
      className={styles.back}
      onClick={() => {
        if (canGoBack) navigate(-1);
        else if (fallback) navigate(fallback, { replace: true });
      }}
    >
      <span aria-hidden="true">←</span> {label}
    </button>
  );
}
