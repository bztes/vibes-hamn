<script lang="ts">
	import {
		ArchiveArrowUp,
		CalendarClock,
		ChevronRight,
		DatabaseBackup,
		Pencil,
		Plus,
		Trash2
	} from '@lucide/svelte';
	import { backupNow, getBackupPlans, removeSchedule } from './backup.remote';
	import { watchJobs } from '#lib/remote/projects.remote.js';
	import Alert from '#lib/components/ui/Alert.svelte';
	import Badge from '#lib/components/ui/Badge.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import Card from '#lib/components/ui/Card.svelte';
	import StatusDot from '#lib/components/ui/StatusDot.svelte';
	import { openJob } from '#lib/components/app/jobs.svelte.js';
	import { confirm } from '#lib/components/ui/confirm.svelte.js';
	import { toast } from '#lib/components/ui/toast.svelte.js';
	import { ago } from '#lib/format.js';
	import ScheduleDialog from './ScheduleDialog.svelte';
	import { BACKUP_ACTION } from './restic';

	let { admin }: { admin: boolean } = $props();

	const query = getBackupPlans();
	const data = $derived(await query);
	type Plan = (typeof data.plans)[number];

	const backedUp = $derived(data.plans.filter((p) => p.settings));
	const inSchedule = (name: string) => backedUp.filter((p) => p.settings?.schedule === name);
	const manual = $derived(backedUp.filter((p) => !p.settings?.schedule));
	/** schedules projects joined that don't exist (anymore) */
	const missing = $derived(
		[
			...new Set(
				backedUp
					.map((p) => p.settings?.schedule ?? '')
					.filter((s) => s && !data.schedules.some((x) => x.name === s))
			)
		].sort()
	);
	const unplanned = $derived(data.plans.filter((p) => !p.settings));

	const jobs = watchJobs();
	/** the latest backup job of each project (the list is newest first) */
	const latestJob = $derived(
		new Map(
			(jobs.current ?? [])
				.filter((j) => j.action === BACKUP_ACTION)
				.toReversed()
				.map((j) => [j.project, j])
		)
	);

	// a finished backup changes the last result
	const finished = $derived(
		(jobs.current ?? [])
			.filter((j) => j.action === BACKUP_ACTION && j.finishedAt)
			.map((j) => j.id)
			.join()
	);
	let seen: string | undefined;
	$effect(() => {
		if (seen !== undefined && finished !== seen) void query.refresh();
		seen = finished;
	});

	type Status = {
		tone: 'running' | 'unhealthy' | 'stopped' | 'busy';
		label: string;
		title?: string;
	};

	function status(plan: Plan): Status {
		const job = latestJob.get(plan.name);
		if (job?.status === 'running') return { tone: 'busy', label: 'Backing up…' };
		if (job?.status === 'queued') return { tone: 'busy', label: 'Waiting' };
		if (plan.last)
			return plan.last.ok
				? { tone: 'running', label: `Backed up ${ago(plan.last.at)}` }
				: {
						tone: 'unhealthy',
						label: `Failed ${ago(plan.last.at)}`,
						title: job?.status === 'failed' ? (job.error ?? undefined) : undefined
					};
		return { tone: 'stopped', label: 'No backup yet' };
	}

	let starting = $state<string | null>(null);

	async function backup(name: string) {
		starting = name;
		try {
			openJob((await backupNow(name)).jobId);
		} catch (e) {
			toast.error('Could not start the backup', e);
		} finally {
			starting = null;
		}
	}

	let dialog = $state(false);
	let editing = $state<{ name: string; calendar: string } | null>(null);

	function edit(schedule: { name: string; calendar: string } | null) {
		editing = schedule;
		dialog = true;
	}

	async function remove(name: string) {
		const ok = await confirm({
			title: `Remove schedule ${name}?`,
			confirmLabel: 'Remove',
			danger: true
		});
		if (!ok) return;
		try {
			const res = await removeSchedule(name);
			if (res.error) toast.error(`Could not remove ${name}`, res.error);
			else toast.success(`Schedule ${name} removed`);
		} catch (e) {
			toast.error(`Could not remove ${name}`, e);
		}
	}
</script>

{#snippet rows(plans: Plan[], numbered: boolean)}
	<div class="divide-y divide-zinc-100 dark:divide-zinc-800/60">
		{#each plans as plan, i (plan.name)}
			{@const s = status(plan)}
			{@const busy = s.tone === 'busy'}
			<div class="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
				{#if numbered}
					<span class="w-4 text-right font-mono text-xs text-zinc-400 tabular-nums">{i + 1}</span>
				{/if}
				<a
					href="/projects/{plan.name}/backups"
					class="group flex min-w-0 flex-1 basis-48 items-center gap-2.5"
				>
					<StatusDot tone={s.tone} pulse={busy} title={s.title} />
					<div class="min-w-0">
						<p class="truncate text-sm font-medium group-hover:underline">{plan.name}</p>
						<p
							class={['text-xs', s.tone === 'unhealthy' ? 'text-danger' : 'text-zinc-500']}
							title={s.title}
						>
							{s.label}
						</p>
					</div>
				</a>
				<div class="flex basis-40 flex-wrap gap-1">
					{#each plan.settings?.repositories ?? [] as repo (repo)}
						<Badge
							tone={plan.missing.includes(repo) ? 'danger' : 'neutral'}
							title={plan.missing.includes(repo) ? 'This repository does not exist' : undefined}
							><DatabaseBackup />{repo}</Badge
						>
					{/each}
					{#if plan.settings?.stop}<Badge>stops project</Badge>{/if}
					{#if plan.settings?.beforeUpdate}<Badge>before updates</Badge>{/if}
				</div>
				<div class="flex items-center gap-1">
					<Button
						size="sm"
						variant="ghost"
						loading={starting === plan.name}
						disabled={busy || starting === plan.name}
						onclick={() => backup(plan.name)}><ArchiveArrowUp /> Back up now</Button
					>
					<Button
						size="icon-sm"
						variant="ghost"
						href="/projects/{plan.name}/backups"
						title="Backup settings of {plan.name}"
						aria-label="Backup settings of {plan.name}"><ChevronRight /></Button
					>
				</div>
			</div>
		{/each}
	</div>
{/snippet}

<div class="grid gap-5">
	<div class="flex flex-wrap items-end justify-between gap-3">
		<div>
			<h2 class="text-base font-semibold text-zinc-900 dark:text-zinc-100">Schedules</h2>
			<p class="max-w-prose text-sm text-zinc-500">
				Projects join a schedule in their Backups tab. When it is due, they are backed up one after
				the other, in this order.
			</p>
		</div>
		{#if admin}
			<Button size="sm" variant="primary" onclick={() => edit(null)}><Plus /> Add schedule</Button>
		{/if}
	</div>

	{#each data.schedules as schedule (schedule.name)}
		{@const plans = inSchedule(schedule.name)}
		<Card title={schedule.name} flush>
			{#snippet actions()}
				<div class="flex items-center gap-3">
					<span class="flex items-center gap-1.5 text-xs text-zinc-500">
						<CalendarClock class="size-3.5" />
						<span class="font-mono">{schedule.calendar}</span>
						{#if schedule.problem}
							<span class="text-danger">· {schedule.problem}</span>
						{:else if schedule.next}
							<span title={new Date(schedule.next).toLocaleString()}
								>· next {ago(schedule.next)}</span
							>
						{:else}
							<span>· never runs</span>
						{/if}
					</span>
					{#if admin}
						<div class="flex">
							<Button
								size="icon-sm"
								variant="ghost"
								title="Edit"
								aria-label="Edit {schedule.name}"
								onclick={() => edit(schedule)}><Pencil /></Button
							>
							<Button
								size="icon-sm"
								variant="danger-ghost"
								title={plans.length ? 'Used by projects' : 'Remove'}
								aria-label="Remove {schedule.name}"
								disabled={plans.length > 0}
								onclick={() => remove(schedule.name)}><Trash2 /></Button
							>
						</div>
					{/if}
				</div>
			{/snippet}
			{#if plans.length}
				{@render rows(plans, true)}
			{:else}
				<p class="px-5 py-4 text-sm text-zinc-500">
					No project joined yet. Choose this schedule in the Backups tab of a project.
				</p>
			{/if}
		</Card>
	{/each}

	{#each missing as name (name)}
		<Card title="{name} (does not exist)" flush>
			<Alert tone="warning" size="sm" class="m-4">
				These projects joined a schedule that was removed: they are not backed up on a schedule.
			</Alert>
			{@render rows(inSchedule(name), false)}
		</Card>
	{/each}

	{#if manual.length}
		<Card title="Manual backups only" description="Backed up before updates or by hand." flush>
			{@render rows(manual, false)}
		</Card>
	{/if}

	{#if unplanned.length}
		<p class="text-xs text-zinc-500">
			Not backed up:
			{#each unplanned as p, i (p.name)}<a
					href="/projects/{p.name}/backups"
					class="text-link hover:underline">{p.name}</a
				>{i < unplanned.length - 1 ? ', ' : ''}{/each}
		</p>
	{/if}
</div>

{#if admin}
	<ScheduleDialog bind:open={dialog} schedule={editing} />
{/if}
