import React, { Suspense, useCallback } from 'react';
import ModeNavigation from './ModeNavigation';
import StudyModeErrorBoundary from './StudyModeErrorBoundary';

const MatchMode = React.lazy(() => import('./MatchMode'));
const SpellingMode = React.lazy(() => import('./SpellingMode'));
const QuizMode = React.lazy(() => import('./QuizMode'));
const LearnMode = React.lazy(() => import('./LearnMode'));
const ShadowingMode = React.lazy(() => import('./ShadowingMode'));

function StudyModeFallback() {
  return (
    <div className="lazy-stage-fallback" role="status" aria-live="polite" aria-label="Đang tải chế độ học">
      <div className="lazy-stage-spinner" aria-hidden="true" />
      <span className="lazy-stage-label">Đang tải chế độ học...</span>
    </div>
  );
}

function StudyModeStage({
  activeSet,
  activeMode,
  activeSetSRSStats,
  studyBoundaryKey,
  dailyOwner,
  sets,
  enrolledLibrarySets = [],
  todayStr,
  dailyNewLimit,
  currentUser,
  appSettings,
  recentLearnedCards,
  onSelectMode,
  onSafeRecoveryFromBoundary,
  onSelectSet,
  onStartSetDue,
  onUpdateSetsFromLearn,
  onUpdateSet,
  onToggleStar,
  onCardChange,
  onUpdateCardIpa,
  onDeleteCard,
  onAddCard,
  onUpdateCard,
  onOpenSettings,
  onOpenFeedback,
  onOpenHandsFree,
  onSaveRecentLearned,
}) {
  const handleSelectPreserveMode = useCallback(
    (id) => onSelectSet(id, true),
    [onSelectSet]
  );
  const handleBackToDue = useCallback(
    () => onSelectMode('due'),
    [onSelectMode]
  );

  return (
    <>
      {activeSet?.isScheduledToday && (
        <div className="raised-scheduled-banner">
          <div className="raised-tag-row">
            <span className="raised-glow-pill">📢 BÀI HỌC THEO LỊCH</span>
            <span className="raised-class-pill">
              {activeSet.scheduleClass === 'all' ? 'Toàn trung tâm' : (activeSet.scheduleClass || 'Lớp học')}
            </span>
          </div>
          <div className="raised-banner-desc">
            {activeSet.scheduleNote
              ? `📝 "${activeSet.scheduleNote}"`
              : 'Giáo viên đã lên lịch học cho bộ từ này hôm nay. Hãy hoàn thành các từ vựng bên dưới nhé!'}
          </div>
        </div>
      )}
      <ModeNavigation
        activeMode={activeMode}
        onSelectMode={onSelectMode}
        srsStats={activeSetSRSStats}
      />

      <StudyModeErrorBoundary
        activeMode={activeMode}
        activeSetId={activeSet?.id}
        boundaryKey={studyBoundaryKey}
        onSafeRecovery={onSafeRecoveryFromBoundary}
      >
        <Suspense fallback={<StudyModeFallback />}>
          {activeMode === 'shadowing' ? (
            <ShadowingMode
              set={activeSet}
              sets={sets}
              recentLearnedCards={recentLearnedCards}
              onSelectSet={handleSelectPreserveMode}
              onBackToLearn={handleBackToDue}
              cards={activeSet?.cards || []}
              activeSetTitle={activeSet?.title || ''}
              onExit={handleBackToDue}
            />
          ) : activeMode === 'match' ? (
            <MatchMode
              set={activeSet}
              sets={sets}
              recentLearnedCards={recentLearnedCards}
              onSelectSet={handleSelectPreserveMode}
              onBackToLearn={handleBackToDue}
            />
          ) : activeMode === 'spelling' ? (
            <SpellingMode
              set={activeSet}
              sets={sets}
              recentLearnedCards={recentLearnedCards}
              onSelectSet={handleSelectPreserveMode}
              onBackToLearn={handleBackToDue}
            />
          ) : activeMode === 'quiz' ? (
            <QuizMode
              set={activeSet}
              sets={sets}
              recentLearnedCards={recentLearnedCards}
              onSelectSet={handleSelectPreserveMode}
              onBackToLearn={handleBackToDue}
            />
          ) : (
            <LearnMode
              key={`${dailyOwner}-${activeSet?.id || 'set'}-${activeMode}`}
              set={activeSet}
              sets={sets}
              enrolledLibrarySets={enrolledLibrarySets}
              todayStr={todayStr}
              dailyNewLimit={dailyNewLimit}
              userId={currentUser?.id ?? 'guest'}
              initialScope={activeMode === 'due' ? 'due' : 'all'}
              onSelectSet={onSelectSet}
              onStartSetDue={onStartSetDue}
              onUpdateSets={onUpdateSetsFromLearn}
              onUpdateSet={onUpdateSet}
              onToggleStar={onToggleStar}
              autoPlayDefault={appSettings.autoPlayAudio}
              onCardChange={onCardChange}
              cardFrontSide={appSettings.cardFrontSide || 'term'}
              examplePlacement={appSettings.examplePlacement || 'back_only'}
              onUpdateCardIpa={onUpdateCardIpa}
              onDeleteCard={onDeleteCard}
              onAddCard={onAddCard}
              onUpdateCard={onUpdateCard}
              onOpenSettings={onOpenSettings}
              onOpenFeedback={onOpenFeedback}
              onOpenHandsFree={onOpenHandsFree}
              recentLearnedCards={recentLearnedCards}
              onSaveRecentLearned={onSaveRecentLearned}
            />
          )}
        </Suspense>
      </StudyModeErrorBoundary>
    </>
  );
}

export default React.memo(StudyModeStage);
