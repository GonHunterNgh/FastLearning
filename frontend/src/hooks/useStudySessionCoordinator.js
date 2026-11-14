import { useStudySessionContext } from '../context/StudySessionContext.js';

/**
 * useStudySessionCoordinator
 * Convenient consumer hook for StudySessionContext
 */
export function useStudySessionCoordinator() {
  return useStudySessionContext();
}

export default useStudySessionCoordinator;
