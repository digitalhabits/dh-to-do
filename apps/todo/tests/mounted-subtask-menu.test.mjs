/**
 * A subtask's ⋮ menu in task details: Move to top and Move to bottom where
 * they apply, Convert to task, and Delete. And the buttons beside it.
 */
import { installDom } from './mounted-dom.mjs';
import { check, suite } from './harness.mjs';
installDom();

suite(async () => {
  const { desktopPage } = await import('./desktop-page.mjs');
  const { $, $$, cardOf, click, openTaskDetails, settle, until } = await import('./page-walk.mjs');
  const page = await desktopPage();
  const { list } = await page.call('/api/todo/lists', 'POST', { name: 'Shed' });
  const { task: parent } = await page.call('/api/todo/tasks', 'POST', { listId: list.id, text: 'Mend the gate' });
  for (const text of ['Buy hinges', 'Oil the latch', 'Paint the posts']) {
    await page.call('/api/todo/tasks', 'POST', { listId: list.id, parentTaskId: parent.id, text });
  }
  await page.mount();
  await until(() => Boolean(cardOf('Mend the gate')));
  await openTaskDetails('Mend the gate');
  await until(() => $$('.task-subtask-row[data-subtask-id]').length === 3);

  const rowOf = (words) => $$('.task-subtask-row[data-subtask-id]').find((r) => r.querySelector('textarea')?.value === words);
  const shown = () => $$('.task-subtask-row[data-subtask-id] textarea').map((t) => t.value);
  const items = () => $$('.task-menu .task-menu-item').map((b) => b.textContent.trim());
  const openMenu = async (words) => {
    click(rowOf(words).querySelector('.task-subtask-more'));
    return until(() => items().length > 0);
  };
  const choose = (label) => click($$('.task-menu .task-menu-item').find((b) => b.textContent.trim() === label));

  check('a subtask has no × of its own', !$('.task-subtask-row[data-subtask-id] .task-subtask-delete'));
  // Focus is first where the app has it, then ⋮, then what a step can be given.
  const buttons = () => [...rowOf('Buy hinges').querySelectorAll('.task-subtask-float button')].map((b) => b.title);
  check('the row has ⋮, due, time and notes, in that order', buttons().filter((b) => !/focus/i.test(b)).join() === 'Subtask options,Due,Estimated time in minutes...,Notes', buttons().join());
  check('with Focus before them', !/focus/i.test(buttons().slice(1).join()), buttons().join());
  const quick = (n) => rowOf('Buy hinges').querySelectorAll('.task-subtask-quick button')[n];
  click(quick(0));
  check('due opens the dates', await until(() => Boolean($('.due-popover-preset'))));
  click($('.due-popover-preset'));
  const stored = () => page.board.query('SELECT due_on FROM todo_tasks WHERE text = ?', ['Buy hinges'])[0];
  check('and the date picked is kept', await until(() => Boolean(stored()?.due_on)), JSON.stringify(stored()));
  click(quick(1));
  check('time opens its picker', await until(() => quick(1).getAttribute('aria-expanded') === 'true'));
  click(quick(1));
  check('and puts it away', await until(() => quick(1).getAttribute('aria-expanded') === 'false'));
  click(quick(2));
  check('notes opens the note', await until(() => Boolean($('.task-subtask-notes'))));
  click(quick(2));
  check('and puts it away', await until(() => !$('.task-subtask-notes')));

  check('the ⋮ opens its menu', await openMenu('Buy hinges'));
  check('the first offers Move to bottom, not to top', items().includes('Move to bottom') && !items().includes('Move to top'), items().join(', '));
  check('and does not list due, time and notes again', items().length === 3, items().join(', '));
  check('and Convert to task and Delete', items().includes('Convert to task') && items().includes('Delete'), items().join(', '));
  choose('Move to bottom');
  check('Move to bottom puts it last', await until(() => shown().join() === 'Oil the latch,Paint the posts,Buy hinges'), shown().join());

  await openMenu('Buy hinges');
  check('the last offers Move to top, not to bottom', items().includes('Move to top') && !items().includes('Move to bottom'), items().join(', '));
  choose('Move to top');
  check('Move to top puts it first', await until(() => shown().join() === 'Buy hinges,Oil the latch,Paint the posts'), shown().join());

  await openMenu('Oil the latch');
  check('a middle one offers both moves', items().includes('Move to top') && items().includes('Move to bottom'), items().join(', '));
  choose('Convert to task');
  const row = (words) => page.board.query('SELECT id, parent_task_id, list_id FROM todo_tasks WHERE text = ?', [words]);
  check('Convert to task makes a task of it', await until(() => row('Oil the latch').length === 1 && row('Oil the latch')[0].parent_task_id === null), JSON.stringify(row('Oil the latch')));
  check('on the parent\'s list', row('Oil the latch')[0]?.list_id === list.id);
  check('and the subtask is gone', await until(() => shown().join() === 'Buy hinges,Paint the posts'), shown().join());
  await settle();
  check('with no Undo for the delete half of it', !$('.undo-toast'));

  await openMenu('Paint the posts');
  choose('Delete');
  check('Delete takes it away', await until(() => row('Paint the posts').length === 0 && shown().join() === 'Buy hinges'), shown().join());
});
