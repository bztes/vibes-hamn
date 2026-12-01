<script lang="ts">
	import { FolderSearch, Save } from '@lucide/svelte';
	import { checkExclude, saveBackup } from './restic.remote';
	import ExcludePicker from './ExcludePicker.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import ErrorOutput from '#lib/components/ui/ErrorOutput.svelte';
	import Card from '#lib/components/ui/Card.svelte';
	import Field from '#lib/components/ui/Field.svelte';
	import Input from '#lib/components/ui/Input.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import Switch from '#lib/components/ui/Switch.svelte';
	import TagInput from '#lib/components/ui/TagInput.svelte';
	import CodeEditor, { type LineNote } from '#lib/components/ui/CodeEditor.svelte';
	import StaleDraft from '#lib/components/app/StaleDraft.svelte';
	import { draftKey, useDraft, type Draft } from '#lib/components/app/drafts.svelte.js';
	import { toast } from '#lib/components/ui/toast.svelte.js';
	import { DEFAULT_SETTINGS, patternPath, type ResticSettings } from './restic';
	import { defaultModes, isDatabaseImage, type ComposeService, type ServiceMode } from './freeze';

	let {
		name,
		settings,
		volumes,
		services,
		dir,
		repositories,
		folderOnly = false
	}: {
		name: string;
		settings: ResticSettings | null;
		volumes: string[];
		/** the services of the compose file */
		services: ComposeService[];
		dir: string;
		/** the repositories of the restic project, `default` first */
		repositories: string[];
		/** only the project folder is backed up (the restic project) */
		folderOnly?: boolean;
	} = $props();

	// the parent re-mounts this component when the stored settings change
	// svelte-ignore state_referenced_locally
	const initial = settings ?? { ...DEFAULT_SETTINGS, services: defaultModes(services) };
	// excluded volumes that don't exist (anymore) stay in the list
	// svelte-ignore state_referenced_locally
	const allVolumes = [...new Set([...volumes, ...initial.excludeVolumes])].sort();
	// paused / stopped services that don't exist (anymore) too
	// svelte-ignore state_referenced_locally
	const allServices = [
		...new Set([...services.map((s) => s.name), ...Object.keys(initial.services)])
	].sort();
	const serviceInfo = (name: string) => services.find((s) => s.name === name);
	const fields = () => ({
		enabled: settings !== null,
		schedule: initial.schedule,
		beforeUpdate: initial.beforeUpdate,
		exclude: initial.exclude.join('\n'),
		included: Object.fromEntries(allVolumes.map((v) => [v, !initial.excludeVolumes.includes(v)])),
		repositories: [...initial.repositories],
		modes: Object.fromEntries(
			allServices.map((s): [string, ServiceMode | ''] => [s, initial.services[s] ?? ''])
		)
	});
	// svelte-ignore state_referenced_locally
	const stored = JSON.stringify(settings);
	// svelte-ignore state_referenced_locally
	const unsaved: Draft<ReturnType<typeof fields>> = useDraft(draftKey(name, 'backups'), {
		base: () => stored,
		dirty: () => dirty,
		value: () => form
	});
	const start = fields();
	const saved = unsaved.saved;
	let form = $state({
		...start,
		...saved,
		// volumes created since the draft started are included, like new ones are
		included: { ...start.included, ...saved?.included },
		modes: { ...start.modes, ...saved?.modes }
	});
	let saving = $state(false);
	let problem = $state<string | null>(null);

	const patterns = $derived(
		form.exclude
			.split('\n')
			.map((l) => l.trim())
			.filter(Boolean)
	);

	// what the patterns match, checked a moment after typing stops
	let checked = $state.raw<string[]>([]);
	$effect(() => {
		const next = patterns;
		const timer = setTimeout(() => (checked = next), 400);
		return () => clearTimeout(timer);
	});
	const check = $derived(
		form.enabled && checked.length ? checkExclude({ name, patterns: checked }) : null
	);
	/** the check result after the end of each line (until edited again) */
	const notes = $derived.by(() => {
		const results = check?.current?.results;
		if (!results || checked !== patterns) return undefined;
		let i = 0;
		return form.exclude.split('\n').map((line): LineNote | null => {
			if (!line.trim()) return null;
			const m = results[i++];
			if (m.all) return { text: 'excludes everything', tone: 'warn' };
			if (!m.first) return { text: 'matches nothing', tone: 'warn' };
			return { text: `✓ ${m.first}${m.count > 1 ? ` +${m.count - 1}` : ''}` };
		});
	});

	let picking = $state(false);
	/** adds or removes the pattern for exactly `rel` */
	function toggleExclude(rel: string, on: boolean) {
		const rest = patterns.filter((p) => patternPath(p) !== rel);
		form.exclude = (on ? [...rest, `/${rel}`] : rest).join('\n');
	}

	const draft = $derived<ResticSettings | null>(
		form.enabled
			? {
					schedule: form.schedule.trim(),
					exclude: patterns,
					excludeVolumes: allVolumes.filter((v) => !form.included[v]),
					beforeUpdate: form.beforeUpdate,
					// the first one runs the schedule
					repositories: form.repositories,
					services: Object.fromEntries(
						allServices.flatMap((s) => (form.modes[s] ? [[s, form.modes[s]]] : []))
					)
				}
			: null
	);
	const missing = (repo: string) =>
		repositories.includes(repo) ? undefined : 'This repository does not exist';
	const dirty = $derived(JSON.stringify(draft) !== stored);

	async function save() {
		saving = true;
		problem = null;
		try {
			const res = await saveBackup({ name, settings: draft });
			if (res.error) problem = res.error;
			else {
				// the parent re-mounts this component with the saved settings
				unsaved.drop();
				toast.success(draft ? 'Backup settings saved' : 'Backups disabled');
			}
		} catch (e) {
			toast.error('Could not save the backup settings', e);
		} finally {
			saving = false;
		}
	}
</script>

<Card
	title="Backup settings"
	description="The project folder and its volumes are backed up incrementally with restic. Stored in compose.meta.json."
>
	<div class="grid gap-5">
		<StaleDraft draft={unsaved} what="The backup settings" ondiscard={() => (form = fields())} />
		<Switch
			bind:checked={form.enabled}
			label="Back up this project"
			description="Adds a resticprofile profile for this project."
		/>

		{#if form.enabled}
			<Field
				label="Schedule"
				hint="resticprofile syntax, e.g. daily, hourly, *-*-* 03:00 or Mon..Fri 22:30. Empty = manual backups only."
				for="restic-schedule"
			>
				<Input id="restic-schedule" bind:value={form.schedule} placeholder="daily" mono />
			</Field>
			<Switch
				bind:checked={form.beforeUpdate}
				label="Back up before updates"
				description="Also before auto updates. The update is cancelled when the backup fails."
			/>

			{#if repositories.length > 1 || form.repositories.some(missing)}
				<Field
					label="Repositories"
					hint="Backed up to each, in this order. The first one runs the schedule."
					for="restic-repositories"
				>
					<TagInput
						id="restic-repositories"
						bind:value={form.repositories}
						options={repositories}
						problem={missing}
						placeholder="Add a repository"
						mono
					/>
				</Field>
			{/if}

			<Field
				label="Exclude"
				hint="restic exclude patterns, one per line. A leading / is the project folder ({dir}), e.g. /logs or *.tmp."
			>
				<CodeEditor
					bind:value={form.exclude}
					language="text"
					minLines={4}
					maxLines={10}
					placeholder="/logs&#10;*.tmp"
					{notes}
				/>
				<div class="flex flex-wrap items-start justify-between gap-2">
					<Button size="xs" onclick={() => (picking = true)}><FolderSearch /> Browse…</Button>
					{#if check?.current?.truncated}
						<p class="text-xs text-zinc-500">
							Large folder: only the first 20,000 files were checked.
						</p>
					{/if}
				</div>
			</Field>
			<ExcludePicker bind:open={picking} {name} {dir} {patterns} ontoggle={toggleExclude} />

			{#if !folderOnly}
				<div class="grid gap-2">
					<p class="text-sm font-medium text-zinc-700 dark:text-zinc-300">Volumes</p>
					{#if allVolumes.length === 0}
						<p class="text-xs text-zinc-500">
							This project has no volumes (yet). Volumes show up here once they were created by a
							deploy.
						</p>
					{:else}
						<div class="grid gap-2 sm:grid-cols-2">
							{#each allVolumes as volume (volume)}
								<Switch
									bind:checked={form.included[volume]}
									label={volume}
									description={volumes.includes(volume) ? undefined : 'does not exist'}
								/>
							{/each}
						</div>
					{/if}
				</div>

				{#if allServices.length}
					<div class="grid gap-2">
						<div>
							<p class="text-sm font-medium text-zinc-700 dark:text-zinc-300">During backups</p>
							<p class="mt-0.5 text-xs text-zinc-500">
								Pause or stop databases for a consistent backup.
							</p>
						</div>
						<ul class="divide-y divide-zinc-100 dark:divide-zinc-800/60">
							{#each allServices as service (service)}
								{@const info = serviceInfo(service)}
								<li class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-2">
									<div class="min-w-0">
										<p class="font-mono text-sm">{service}</p>
										{#if !info}
											<p class="text-xs text-zinc-500">does not exist</p>
										{:else if isDatabaseImage(info.image) && !form.modes[service]}
											<p class="text-xs text-warning">
												{info.image}: a database may be backed up inconsistently while it runs
											</p>
										{:else if info.image}
											<p class="truncate text-xs text-zinc-500">{info.image}</p>
										{/if}
									</div>
									<div class="w-40">
										<Select
											size="sm"
											class="w-full"
											aria-label="{service} during backups"
											bind:value={form.modes[service]}
										>
											<option value="">Keep running</option>
											<option value="pause">Pause</option>
											<option value="stop">Stop</option>
										</Select>
									</div>
								</li>
							{/each}
						</ul>
					</div>
				{/if}
			{/if}
		{/if}

		{#if problem}
			<ErrorOutput text={problem} />
		{/if}

		<div class="flex justify-end border-t border-zinc-100 pt-4 dark:border-zinc-800/60">
			<Button
				variant="primary"
				onclick={save}
				loading={saving}
				disabled={!dirty || saving || draft?.repositories.length === 0}><Save /> Save</Button
			>
		</div>
	</div>
</Card>
