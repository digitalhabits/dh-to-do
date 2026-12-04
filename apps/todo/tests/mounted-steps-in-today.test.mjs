/**
 * Steps due today, on the board: a step due today or before, of a task not
 * in Today, is a card of the Today column (lib/todo/step-due.ts). It starts
 * at the top, and a drag in Today gives it a place there. Its tick marks
 * the step done and it goes; a parent in Today keeps its steps to itself.
 * Every list and task is invented.
 */
import { installDom } from './mounted-dom.mjs';
import { check, suite } from './harness.mjs';
installDom();

suite(async () => {
  const { desktopPage } = await import('./desktop-page.mjs');
  const { $$, click, drag, stubBoxes, stubPointAt, until } = await import('./page-walk.mjs');
  const { todayDueOn } = await import('@/lib/todo/task-draft');
  localStorage.setItem('redd-plan-todo-kanban', '1');
  globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
  Object.defineProperty(window.HTMLElement.prototype, 'offsetWidth', { configurable: true, get() { return this.classList.contains('todo-shell') ? 1600 : 100; } });
  Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', { configurable: true, get() { return this.classList.contains('todo-shell') ? 900 : 20; } });
  const page = await desktopPage();
  const today = todayDueOn();
  const { list } = await page.call('/api/todo/lists', 'POST', { name: 'Shed' });
  const later = (await page.call('/api/todo/tasks', 'POST', { listId: list.id, text: 'Paint the fence' })).task;
  const now = (await page.call('/api/todo/tasks', 'POST', { listId: list.id, text: 'Sweep the yard', isToday: true })).task;
  await page.call('/api/todo/tasks', 'POST', { listId: list.id, parentTaskId: later.id, text: 'Buy the paint', dueOn: today });
  await page.call('/api/todo/tasks', 'POST', { listId: list.id, parentTaskId: later.id, text: 'Sand the boards', dueOn: '2099-01-01' });
  await page.call('/api/todo/tasks', 'POST', { listId: list.id, parentTaskId: now.id, text: 'Find the broom', dueOn: today });
  await page.mount();
  const todayCards = () => $$('.board-column[data-board-column="today"] .board-column-tasks > .task-item');
  const stepCards = () => todayCards().filter((c) => c.querySelector('.task-step-parent'));
  const todayWords = () => todayCards().map((c) => c.querySelector('.task-text')?.textContent).join(' | ');
  const words = () => stepCards().map((c) => c.querySelector('.task-text')?.textContent).join(' | ');
  check('a step due today, of a task not in Today, is a card in Today', await until(() => words() === 'Buy the paint'), words());
  check('with its task above its name', stepCards()[0]?.querySelector('.task-step-parent')?.textContent === 'Paint the fence');
  check('and no ⋮, as it has no column or list to move to', !stepCards()[0]?.querySelector('.task-row-more'));
  check('a task in Today keeps its own steps (Find the broom is not a card)', !words().includes('Find the broom'));
  check('it is in the column\'s list, above Today\'s task to start with', todayWords() === 'Buy the paint | Sweep the yard', todayWords());

  // Carried below the task, it keeps that place: in its Today field, not its place under its task.
  const undoBoxes = stubBoxes((el) => {
    if (!el.classList?.contains('task-item')) return null;
    const rows = Array.from(el.parentElement?.children ?? []).filter((r) => r.classList.contains('task-item'));
    return { left: 0, top: 100 + rows.indexOf(el) * 40, width: 200, height: 30 };
  });
  const column = $$('.board-column[data-board-column="today"]')[0];
  const undoPoint = stubPointAt(() => column);
  const stepBefore = page.board.query('SELECT position FROM todo_tasks WHERE text = ?', ['Buy the paint'])[0].position;
  await drag(stepCards()[0], { x: 10, y: 110 }, { x: 10, y: 170 });
  check('a drag puts the step below the task', await until(() => todayWords() === 'Sweep the yard | Buy the paint'), todayWords());
  const stepRow = () => page.board.query('SELECT position, today_position FROM todo_tasks WHERE text = ?', ['Buy the paint'])[0];
  check('and writes its place in Today', await until(() => stepRow().today_position != null), JSON.stringify(stepRow()));
  check('and leaves its place under its task alone', stepRow().position === stepBefore, JSON.stringify(stepRow()));
  check('it is still a step of its task', page.board.query('SELECT parent_task_id FROM todo_tasks WHERE text = ?', ['Buy the paint'])[0].parent_task_id === later.id);
  // And a task carried below the step goes there: the step is not held at the end.
  await drag(todayCards()[0], { x: 10, y: 110 }, { x: 10, y: 170 });
  check('a task carried below a step goes below it', await until(() => todayWords() === 'Buy the paint | Sweep the yard'), todayWords());
  undoPoint();
  undoBoxes();
  click(stepCards()[0].querySelector('.task-checkbox'));
  check(
    'its tick marks the step done',
    await until(() => page.board.query('SELECT completed FROM todo_tasks WHERE text = ?', ['Buy the paint'])[0]?.completed === 1)
  );
  check('and it leaves the column', await until(() => stepCards().length === 0), words());
  const doneCards = () => $$('.done-tasks .task-item');
  const doneStep = () => doneCards().find((c) => c.querySelector('.task-text')?.textContent === 'Buy the paint');
  check('and shows in Done as a card of its own', await until(() => Boolean(doneStep())), doneCards().map((c) => c.textContent).join(' | '));
  check('with its task above its name there too', doneStep()?.querySelector('.task-step-parent')?.textContent === 'Paint the fence');
  localStorage.removeItem('redd-plan-todo-kanban');
});
