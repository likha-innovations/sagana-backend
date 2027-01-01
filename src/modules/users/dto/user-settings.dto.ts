import { createZodDto } from 'nestjs-zod';
import { z } from 'zod/v4';

const theme = z.enum(['light', 'dark']);
const language = z.enum(['en', 'tl']);
const toggle = z.boolean();

export const displaySettings = z.object({
  theme: theme.default('light'),
  language: language.default('en'),
});

export const operatorSettings = displaySettings.extend({
  notifications: z
    .object({
      inApp: toggle.default(true),
      push: toggle.default(true),
    })
    .prefault({}),
});

function hasChanges(value: object) {
  return Object.keys(value).length > 0;
}

const patch = z
  .strictObject({
    theme: theme.optional(),
    language: language.optional(),
    notifications: z
      .strictObject({
        inApp: toggle.optional(),
        push: toggle.optional(),
      })
      .refine(hasChanges, 'Supply at least one notification preference')
      .optional(),
  })
  .refine(hasChanges, 'Supply at least one setting');

export class UpdateSettingsDto extends createZodDto(patch) {}
