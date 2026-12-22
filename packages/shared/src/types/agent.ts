import { z } from 'zod';

export const AGENT_TEMPLATE_PLACEHOLDERS = [
  '{{prompt}}',
  '{{workdir}}',
  '{{task_id}}',
  '{{task_title}}',
  '{{mcp_url}}',
] as const;

export type AgentTemplatePlaceholder = (typeof AGENT_TEMPLATE_PLACEHOLDERS)[number];

export interface AgentTemplateVariables {
  prompt: string;
  workdir?: string | null;
  task_id?: string;
  task_title?: string;
  mcp_url?: string;
}

export const AgentProfileSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1),
  command: z.string().trim().min(1),
  argsTemplate: z.array(z.string()),
  interactiveArgsTemplate: z.array(z.string()).optional(),
  description: z.string(),
  supportsStdin: z.boolean(),
  builtIn: z.boolean(),
  detected: z.boolean().optional(),
});
export type AgentProfile = z.infer<typeof AgentProfileSchema>;

export const CreateAgentProfileInputSchema = z.object({
  id: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1),
  command: z.string().trim().min(1),
  argsTemplate: z.array(z.string()).default(['{{prompt}}']),
  interactiveArgsTemplate: z.array(z.string()).optional(),
  description: z.string().default(''),
  supportsStdin: z.boolean().default(true),
});
export type CreateAgentProfileInput = z.input<typeof CreateAgentProfileInputSchema>;
export type ParsedCreateAgentProfileInput = z.output<typeof CreateAgentProfileInputSchema>;

export const UpdateAgentProfileInputSchema = z.object({
  name: z.string().trim().min(1).optional(),
  command: z.string().trim().min(1).optional(),
  argsTemplate: z.array(z.string()).optional(),
  interactiveArgsTemplate: z.array(z.string()).optional(),
  description: z.string().optional(),
  supportsStdin: z.boolean().optional(),
});
export type UpdateAgentProfileInput = z.infer<typeof UpdateAgentProfileInputSchema>;

export const AgentLaunchOptionsSchema = z.object({
  model: z.string().trim().min(1).nullable().optional(),
  effort: z.string().trim().min(1).nullable().optional(),
  permissionMode: z.string().trim().min(1).nullable().optional(),
  workflow: z.string().trim().min(1).nullable().optional(),
  extraFlags: z.array(z.string().trim().min(1)).optional(),
});
export type AgentLaunchOptions = z.infer<typeof AgentLaunchOptionsSchema>;

export const AgentOptionChoiceSchema = z.object({
  value: z.string().min(1),
  label: z.string().min(1),
  description: z.string().optional(),
  badge: z.string().optional(),
});
export type AgentOptionChoice = z.infer<typeof AgentOptionChoiceSchema>;

export const AgentModelOptionSchema = z.object({
  value: z.string().min(1),
  label: z.string().min(1),
  supportedEfforts: z.array(z.string().min(1)).optional(),
});
export type AgentModelOption = z.infer<typeof AgentModelOptionSchema>;

export const AgentCapabilitySpecSchema = z.object({
  targetId: z.string().min(1),
  models: z.array(AgentModelOptionSchema),
  defaultModel: z.string().nullable().optional(),
  efforts: z.array(AgentOptionChoiceSchema),
  defaultEffort: z.string().nullable().optional(),
  modes: z.array(AgentOptionChoiceSchema),
  defaultMode: z.string().nullable().optional(),
  workflows: z.array(AgentOptionChoiceSchema),
  toggles: z.array(AgentOptionChoiceSchema),
});
export type AgentCapabilitySpec = z.infer<typeof AgentCapabilitySpecSchema>;

export const AgentCapabilitiesResponseSchema = z.object({
  capabilities: z.record(z.string(), AgentCapabilitySpecSchema),
  updatedAt: z.string().min(1),
});
export type AgentCapabilitiesResponse = z.infer<typeof AgentCapabilitiesResponseSchema>;

export function formatPromptWithWorkflow(
  prompt: string,
  workflow?: string | null,
): string {
  const normalizedWorkflow = workflow?.trim();
  if (!normalizedWorkflow) {
    return prompt;
  }

  const trimmedStart = prompt.trimStart();
  if (!trimmedStart) {
    return normalizedWorkflow;
  }

  const wfLower = normalizedWorkflow.toLowerCase();
  const promptLower = trimmedStart.toLowerCase();
  if (
    promptLower === wfLower ||
    (promptLower.startsWith(wfLower) &&
      /\s/.test(trimmedStart.charAt(normalizedWorkflow.length)))
  ) {
    return prompt;
  }

  return `${normalizedWorkflow} ${trimmedStart}`;
}

export function renderArgsTemplate(
  argsTemplate: readonly string[],
  vars: AgentTemplateVariables,
): string[] {
  const replacements: Record<AgentTemplatePlaceholder, string> = {
    '{{prompt}}': vars.prompt,
    '{{workdir}}': vars.workdir ?? '',
    '{{task_id}}': vars.task_id ?? '',
    '{{task_title}}': vars.task_title ?? '',
    '{{mcp_url}}': vars.mcp_url ?? '',
  };

  return argsTemplate.map((arg) => {
    let rendered = arg;
    for (const placeholder of AGENT_TEMPLATE_PLACEHOLDERS) {
      if (rendered.includes(placeholder)) {
        rendered = rendered.split(placeholder).join(replacements[placeholder]);
      }
    }
    return rendered;
  });
}
