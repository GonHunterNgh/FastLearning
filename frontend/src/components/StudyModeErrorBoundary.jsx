import React from 'react';
import ErrorBoundary from './ErrorBoundary';

export default function StudyModeErrorBoundary({
  children,
  activeMode,
  activeSetId,
  onSafeRecovery,
  boundaryKey = 0,
}) {
  return (
    <ErrorBoundary
      key={`${boundaryKey}-${activeSetId || 'none'}-${activeMode || 'learn'}`}
      variant="study"
      activeMode={activeMode}
      activeSetId={activeSetId}
      onSafeRecovery={onSafeRecovery}
    >
      {children}
    </ErrorBoundary>
  );
}
