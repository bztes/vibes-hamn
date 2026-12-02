<script lang="ts">
	import { Plus, Save } from '@lucide/svelte';
	import { addSchedule, checkSchedule, saveSchedule } from './backup.remote';
	import Button from '#lib/components/ui/Button.svelte';
	import Dialog from '#lib/components/ui/Dialog.svelte';
	import ErrorOutput from '#lib/components/ui/ErrorOutput.svelte';
	import Field from '#lib/components/ui/Field.svelte';
	import Input from '#lib/components/ui/Input.svelte';
	import { toast } from '#lib/components/ui/toast.svelte.js';
	import { DEFAULT_SCHEDULE } from './restic';

	let {
		open = $bindable(),
		schedule
	}: {
		open: boolean;
		/** the schedule to edit, `null` = add one */
		schedule: { name: string; calendar: string } | null;
	} = $props();

	let name = $state('');
	let calendar = $state('');
	let saving = $state(false);
	let problem = $state<string | null>(null);

	// reset whenever the dialog opens
	$effect.pre(() => {
		if (!open) return;
		name = schedule?.name ?? '';
		calendar = schedule?.calendar ?? DEFAULT_SCHEDULE.calendar;
		problem = null;
	});

	// the next run, checked a moment after typing stops
	let typed = $state('');
	$effect(() => {
		const next = calendar.trim();
		const timer = setTimeout(() => (typed = next), 300);
		return () => clearTimeout(timer);
	});
	const check = $derived(open && typed ? checkSchedule(typed) : null);

	async function save() {
		saving = true;
		problem = null;
		try {
			const value = { name: name.trim(), calendar: calendar.trim() };
			const res = schedule ? await saveSchedule(value) : await addSchedule(value);
			if (res.error) problem = res.error;
			else {
				open = false;
				toast.success(`Schedule ${value.name} ${schedule ? 'saved' : 'added'}`);
			}
		} catch (e) {
			toast.error('Could not save the schedule', e);
		} finally {
			saving = false;
		}
	}
</script>

<Dialog
	bind:open
	title={schedule ? `Edit schedule ${schedule.name}` : 'Add schedule'}
	description="The projects of a schedule are backed up one after the other."
>
	<form
		id="schedule-form"
		class="grid gap-5"
		onsubmit={(e) => {
			e.preventDefault();
			void save();
		}}
	>
		{#if !schedule}
			<Field label="Name" hint="e.g. nightly — lowercase letters and digits" for="schedule-name">
				<Input
					id="schedule-name"
					bind:value={name}
					placeholder="nightly"
					spellcheck={false}
					autocomplete="off"
					mono
				/>
			</Field>
		{/if}
		<Field
			label="Runs at"
			hint="e.g. 02:00, Sun 04:00, Mon..Fri 22:30, *-*-01 03:00 or hourly"
			for="schedule-calendar"
		>
			<Input id="schedule-calendar" bind:value={calendar} placeholder="02:00" mono />
			{#if check?.current && typed === calendar.trim()}
				{@const c = check.current}
				<p class={['text-xs', c.problem ? 'text-red-600 dark:text-red-400' : 'text-zinc-500']}>
					{c.problem ?? (c.next ? `Next run ${new Date(c.next).toLocaleString()}` : 'Never runs')}
				</p>
			{/if}
		</Field>
		{#if problem}
			<ErrorOutput text={problem} />
		{/if}
	</form>
	{#snippet footer()}
		<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
		<Button
			type="submit"
			form="schedule-form"
			variant="primary"
			loading={saving}
			disabled={saving || !name.trim() || !calendar.trim() || !!check?.current?.problem}
		>
			{#if schedule}<Save /> Save{:else}<Plus /> Add{/if}
		</Button>
	{/snippet}
</Dialog>
