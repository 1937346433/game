using System;
using System.Collections.Generic;

namespace AbyssCode
{
    public sealed class EngineStore
    {
        private const int MaxUndo = 60;
        private readonly List<Dictionary<string, object>> undoStack = new List<Dictionary<string, object>>();
        private readonly List<Dictionary<string, object>> redoStack = new List<Dictionary<string, object>>();
        private string savedJson;

        public Dictionary<string, object> Project { get; private set; }
        public int Revision { get; private set; }
        public bool Dirty { get { return savedJson != null && Serialize() != savedJson; } }

        public EngineStore(Dictionary<string, object> project)
        {
            Project = (Dictionary<string, object>)EngineModel.Clone(project);
            EngineModel.Validate(Project);
            savedJson = Serialize();
        }

        public string Serialize()
        {
            return EngineModel.Serialize(Project);
        }

        public void MarkSaved()
        {
            savedJson = Serialize();
        }

        public bool Commit(Action<Dictionary<string, object>> mutator)
        {
            var next = (Dictionary<string, object>)EngineModel.Clone(Project);
            mutator(next);
            try
            {
                EngineModel.Validate(next);
            }
            catch (EngineValidationException)
            {
                throw;
            }
            if (EngineModel.Serialize(next) == EngineModel.Serialize(Project)) return false;
            undoStack.Add(Project);
            if (undoStack.Count > MaxUndo) undoStack.RemoveAt(0);
            Project = next;
            redoStack.Clear();
            Revision++;
            return true;
        }

        public bool Undo()
        {
            if (undoStack.Count == 0) return false;
            redoStack.Add(Project);
            Project = undoStack[undoStack.Count - 1];
            undoStack.RemoveAt(undoStack.Count - 1);
            Revision++;
            return true;
        }

        public bool Redo()
        {
            if (redoStack.Count == 0) return false;
            undoStack.Add(Project);
            Project = redoStack[redoStack.Count - 1];
            redoStack.RemoveAt(redoStack.Count - 1);
            Revision++;
            return true;
        }

        public bool CanUndo { get { return undoStack.Count > 0; } }
        public bool CanRedo { get { return redoStack.Count > 0; } }
    }
}
