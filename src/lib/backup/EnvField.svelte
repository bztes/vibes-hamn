<script lang="ts">
	import { untrack } from 'svelte';
	import CodeEditor from '#lib/components/ui/CodeEditor.svelte';
	import Field from '#lib/components/ui/Field.svelte';
	import { backendEnvHint, parseEnv, switchEnv } from './restic';

	let {
		value = $bindable(),
		backend,
		stored = false
	}: {
		/** `KEY=value` lines */
		value: string;
		/** restic backend of the repository, e.g. `rest` or `s3`; a local one needs no environment */
		backend: string | undefined;
		/** editing a stored repository: empty values keep the stored ones */
		stored?: boolean;
	} = $props();

	const hint = $derived(backendEnvHint(backend));
	const problem = $derived(parseEnv(value).problem);

	// start with the variables of the backend, again whenever it changes
	let last: string | undefined;
	$effect(() => {
		const next = backend;
		untrack(() => (value = switchEnv(value, last, next)));
		last = next;
	});
</script>

{#if hint}
	<Field
		label="Environment"
		hint={stored
			? 'Credentials of the repository, one KEY=value per line. An empty value keeps the stored one, a removed line removes it.'
			: hint}
		issues={problem ? [{ message: problem }] : []}
	>
		<CodeEditor bind:value language="text" minLines={3} maxLines={10} placeholder="KEY=value" />
	</Field>
{/if}
