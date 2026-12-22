import type { DockEdge, Task } from '@knotty/shared';

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowSizeSpec {
  readonly width: number;
  readonly height: number;
  readonly minWidth: number;
  readonly minHeight: number;
}

/** Compact Task Hub window (`?view=workspace`) */
export const COMPACT_HUB_WINDOW_SIZE: WindowSizeSpec = {
  width: 460,
  height: 600,
  minWidth: 380,
  minHeight: 420,
};

/** Standalone New Task Composer window (`?view=create`) */
export const CREATE_TASK_WINDOW_SIZE: WindowSizeSpec = {
  width: 580,
  height: 620,
  minWidth: 480,
  minHeight: 460,
};

/** Per-Task Independent window (`?view=task&taskId=...`) */
export const DEFAULT_TASK_WINDOW_SIZE: WindowSizeSpec = {
  width: 680,
  height: 580,
  minWidth: 500,
  minHeight: 420,
};

export const TASK_WINDOW_CASCADE_STEP = {
  x: 28,
  y: 28,
} as const;

export function buildTaskWindowSearch(taskId: string): string {
  return `?view=task&taskId=${encodeURIComponent(taskId)}`;
}

export function clampWindowBoundsToWorkArea(
  bounds: WindowBounds,
  workArea: WindowBounds,
  minWidth: number,
  minHeight: number,
): WindowBounds {
  const width = Math.max(minWidth, Math.min(Math.round(bounds.width), workArea.width - 24));
  const height = Math.max(minHeight, Math.min(Math.round(bounds.height), workArea.height - 24));
  const maxX = workArea.x + workArea.width - width;
  const maxY = workArea.y + workArea.height - height;
  const x = Math.max(workArea.x, Math.min(Math.round(bounds.x), maxX));
  const y = Math.max(workArea.y, Math.min(Math.round(bounds.y), maxY));
  return { x, y, width, height };
}

/**
 * Computes clean `+28px, +28px` cascaded bounds for a newly opened per-task OS window,
 * keeping clear of the docked floating braided cord and wrapping gracefully within the
 * display workArea when many task windows are open simultaneously.
 */
export function computeCascadedTaskWindowBounds(
  existingBounds: readonly Pick<WindowBounds, 'x' | 'y'>[],
  workArea: WindowBounds,
  dockEdge: DockEdge = 'right',
  sizeSpec: WindowSizeSpec = DEFAULT_TASK_WINDOW_SIZE,
): WindowBounds {
  const width = Math.max(
    sizeSpec.minWidth,
    Math.min(sizeSpec.width, workArea.width - 40),
  );
  const height = Math.max(
    sizeSpec.minHeight,
    Math.min(sizeSpec.height, workArea.height - 48),
  );

  const cordClearance = 108;
  const usableLeft = workArea.x + (dockEdge === 'left' ? cordClearance : 24);
  const usableRight = workArea.x + workArea.width - (dockEdge === 'right' ? cordClearance : 24);
  const usableWidth = Math.max(width, usableRight - usableLeft);

  const maxX = workArea.x + workArea.width - width - 16;
  const maxY = workArea.y + workArea.height - height - 16;
  const baseX = Math.max(
    workArea.x + 16,
    Math.min(Math.round(usableLeft + (usableWidth - width) * 0.42), maxX),
  );
  const baseY = Math.max(
    workArea.y + 24,
    Math.min(Math.round(workArea.y + (workArea.height - height) * 0.24), maxY),
  );

  const isOccupied = (x: number, y: number): boolean =>
    existingBounds.some((b) => Math.abs(b.x - x) < 12 && Math.abs(b.y - y) < 12);

  for (let step = 0; step < 16; step++) {
    const wrapped = step % 8;
    const cycle = Math.floor(step / 8);
    const candidateX = baseX + wrapped * TASK_WINDOW_CASCADE_STEP.x + cycle * 42;
    const candidateY = baseY + wrapped * TASK_WINDOW_CASCADE_STEP.y;
    const clamped = clampWindowBoundsToWorkArea(
      { x: candidateX, y: candidateY, width, height },
      workArea,
      sizeSpec.minWidth,
      sizeSpec.minHeight,
    );
    if (!isOccupied(clamped.x, clamped.y)) {
      return clamped;
    }
  }

  const fallbackStep = existingBounds.length % 8;
  return clampWindowBoundsToWorkArea(
    {
      x: baseX + fallbackStep * TASK_WINDOW_CASCADE_STEP.x,
      y: baseY + fallbackStep * TASK_WINDOW_CASCADE_STEP.y,
      width,
      height,
    },
    workArea,
    sizeSpec.minWidth,
    sizeSpec.minHeight,
  );
}

/** Adds a taskId to the open-windows list without duplicates. */
export function addOpenTaskId(openIds: readonly string[], taskId: string): string[] {
  const cleanId = taskId.trim();
  if (!cleanId) return [...openIds];
  if (openIds.includes(cleanId)) {
    return [...openIds];
  }
  return [...openIds, cleanId];
}

/** Removes a taskId from the open-windows list. */
export function removeOpenTaskId(openIds: readonly string[], taskId: string): string[] {
  return openIds.filter((id) => id !== taskId);
}

/** Drops open-window IDs whose underlying tasks were deleted or cleared. */
export function reconcileOpenTaskIds(
  openIds: readonly string[],
  tasks: readonly Pick<Task, 'id'>[],
): string[] {
  const liveIds = new Set(tasks.map((t) => t.id));
  return openIds.filter((id) => liveIds.has(id));
}

/**
 * Determines whether a standalone per-task window should automatically close because
 * its task has been deleted from daemon state.
 * Only triggers after the task was observed at least once (`hadObservedTask`) so a
 * freshly created window doesn't close before its initial snapshot arrives.
 */
export function shouldAutoCloseTaskWindow(
  taskId: string | null,
  hadObservedTask: boolean,
  tasks: readonly Pick<Task, 'id'>[],
): boolean {
  if (!taskId || !hadObservedTask) return false;
  return !tasks.some((t) => t.id === taskId);
}
