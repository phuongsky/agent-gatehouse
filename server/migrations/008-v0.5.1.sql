ALTER TABLE tasks ADD COLUMN parent_task_id TEXT;
ALTER TABLE autopilot ADD COLUMN extra_instructions TEXT;
ALTER TABLE autopilot ADD COLUMN preset_files TEXT;
ALTER TABLE autopilot ADD COLUMN skip_plan INTEGER NOT NULL DEFAULT 0;
