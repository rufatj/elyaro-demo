/* Undo/redo: hər dəyişiklik modelin "əvvəl" və "sonra" JSON şəklidir. Bu yanaşma bütün redaktələri (forma sahələri, 3D köçürmə,
   divar çəkmə, kataloqdan əlavə) eyni üsulla geri qaytarır — hər əməliyyat üçün ayrıca "undo" kodu yazmağa ehtiyac qalmır.
   Saf modul: three.js və DOM-dan asılı deyil (node testləri). */

export function createHistory(limit = 80) {
  let baseline = null;
  let undoStack = [];
  let redoStack = [];
  const listeners = [];
  function notify() { for (const listener of listeners) { listener(); } }
  return {
    /* Model tam dəyişəndə (yeni model, import, nümunəyə qayıt) tarixçə sıfırlanır */
    reset(model) { baseline = JSON.stringify(model); undoStack = []; redoStack = []; notify(); },
    /* Dəyişiklikdən sonra çağırılır: fərq varsa yığına düşür. true — yeni addım yarandı */
    record(model, label) {
      const current = JSON.stringify(model);
      if (baseline === null) { baseline = current; return false; }
      if (current === baseline) { return false; }
      undoStack.push({ label: label || 'Dəyişiklik', before: baseline, after: current });
      if (undoStack.length > limit) { undoStack.shift(); }
      redoStack = [];
      baseline = current;
      notify();
      return true;
    },
    undo() {
      const step = undoStack.pop();
      if (!step) { return null; }
      redoStack.push(step);
      baseline = step.before;
      notify();
      return { model: JSON.parse(step.before), label: step.label };
    },
    redo() {
      const step = redoStack.pop();
      if (!step) { return null; }
      undoStack.push(step);
      baseline = step.after;
      notify();
      return { model: JSON.parse(step.after), label: step.label };
    },
    canUndo() { return undoStack.length > 0; },
    canRedo() { return redoStack.length > 0; },
    undoLabel() { return undoStack.length ? undoStack[undoStack.length - 1].label : ''; },
    redoLabel() { return redoStack.length ? redoStack[redoStack.length - 1].label : ''; },
    size() { return { undo: undoStack.length, redo: redoStack.length }; },
    onChange(listener) { listeners.push(listener); }
  };
}
