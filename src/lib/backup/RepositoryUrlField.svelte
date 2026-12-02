<script lang="ts">
	import { CircleCheck } from '@lucide/svelte';
	import Field from '#lib/components/ui/Field.svelte';
	import Input from '#lib/components/ui/Input.svelte';
	import { parseRepository } from './restic';

	let { value = $bindable(), id }: { value: string; id: string } = $props();

	const info = $derived(parseRepository(value));
</script>

<Field label="Repository" for={id}>
	<Input
		{id}
		bind:value
		placeholder="/srv/backups/restic"
		aria-invalid={!!info?.problem}
		aria-describedby="{id}-info"
		spellcheck={false}
		autocomplete="off"
		mono
	/>
	{#snippet hint()}
		<p id="{id}-info" class="text-xs">
			{#if !info}
				<span class="text-zinc-500">
					A folder on this host or any restic repository, e.g. rest:https://…, s3:…, b2:…, sftp:…
				</span>
			{:else if info.problem}
				<span class="text-red-600 dark:text-red-400">{info.problem}</span>
			{:else}
				<span class="flex items-start gap-1.5 text-zinc-600 dark:text-zinc-400">
					<CircleCheck class="mt-px size-3.5 shrink-0 text-emerald-500" />
					<span>
						<span class="font-medium text-zinc-700 dark:text-zinc-300">{info.label}</span>
						<code class="font-mono break-all">{info.location}</code>
					</span>
				</span>
			{/if}
		</p>
	{/snippet}
</Field>
