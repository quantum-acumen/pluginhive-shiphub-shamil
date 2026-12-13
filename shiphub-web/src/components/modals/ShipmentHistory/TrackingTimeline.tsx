
import type { TrackingEvent } from '@/types/shipment.types';
import styles from './TrackingTimeline.module.css';

interface TrackingTimelineProps {
  events: TrackingEvent[];
}

export function TrackingTimeline({
  events,
}: TrackingTimelineProps) {
  if (!events.length) {
    return (
      <div className={styles.empty}>
        <p>No tracking updates available yet.</p>
        <span>We'll show carrier updates here as they arrive.</span>
      </div>
    );
  }

  const sortedEvents = [...events].sort(
    (a, b) =>
      new Date(b.occurredAt).getTime() -
      new Date(a.occurredAt).getTime()
  );

  return (
    <div className={styles.timeline}>
      {sortedEvents.map((event, index) => (
        <div className={styles.event} key={event.eventId || `${event.status}-${event.occurredAt}`}>
          <div className={styles.markerColumn}>
            <span
              className={`${styles.marker} ${
                index === 0 ? styles.latest : ''
              }`}
            />

            {index !== sortedEvents.length - 1 && (
              <span className={styles.line} />
            )}
          </div>

          <div className={styles.eventContent}>
            <strong>{event.status.replaceAll('_', ' ')}</strong>

            {event.description && (
              <p>{event.description}</p>
            )}

            {event.location && (
              <span>{event.location}</span>
            )}

            <time dateTime={event.occurredAt}>
              {new Date(event.occurredAt).toLocaleString()}
            </time>
          </div>
        </div>
      ))}
    </div>
  );
}
