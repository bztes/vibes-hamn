<script lang="ts">
	import { X } from '@lucide/svelte';
	import Badge from './Badge.svelte';
	import { input } from './Input.svelte';

	let {
		value = $bindable([]),
		options,
		id,
		placeholder = 'Add…',
		problem,
		mono = false
	}: {
		/** the chosen tags, in the order they were added */
		value: string[];
		/** the tags that can be added */
		options: string[];
		id?: string;
		placeholder?: string;
		/** why a chosen tag is invalid (e.g. it no longer exists), shown in red */
		problem?: (tag: string) => string | undefined;
		mono?: boolean;
	} = $props();

	const listId = $props.id();
	let text = $state('');
	let field = $state<HTMLInputElement>();
	const available = $derived(options.filter((o) => !value.includes(o)));

	function add(tag: string) {
		tag = tag.trim();
		if (!available.includes(tag)) return;
		value = [...value, tag];
		text = '';
	}

	function onkeydown(e: KeyboardEvent) {
		if ((e.key === 'Enter' || e.key === ',') && text.trim()) {
			e.preventDefault();
			add(text);
		} else if (e.key === 'Backspace' && !text && value.length) {
			value = value.slice(0, -1);
		}
	}

	// picked from the suggestions (Chrome: insertReplacementText, Firefox: no inputType)
	function oninput(e: Event) {
		const type = (e as InputEvent).inputType;
		if (!type || type === 'insertReplacementText') add(text);
	}
</script>

<!-- the box focuses its input, the input itself is keyboard accessible -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
	class={input({
		multiline: true,
		class:
			'flex min-h-9 cursor-text flex-wrap items-center gap-1.5 px-2 py-1.5 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/20'
	})}
	onclick={() => field?.focus()}
>
	{#each value as tag (tag)}
		{@const why = problem?.(tag)}
		<Badge tone={why ? 'danger' : 'neutral'} title={why} class={mono ? 'font-mono' : undefined}>
			{tag}
			<button
				type="button"
				class="-mr-0.5 rounded-sm text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
				aria-label="Remove {tag}"
				onclick={(e) => {
					e.stopPropagation();
					value = value.filter((t) => t !== tag);
				}}><X /></button
			>
		</Badge>
	{/each}
	<input
		bind:this={field}
		{id}
		bind:value={text}
		list={listId}
		{onkeydown}
		{oninput}
		placeholder={value.length ? '' : placeholder}
		autocomplete="off"
		spellcheck={false}
		class={[
			'min-w-24 flex-1 bg-transparent outline-none placeholder:text-zinc-400',
			{ 'font-mono': mono }
		]}
	/>
	<datalist id={listId}>
		{#each available as option (option)}
			<option value={option}></option>
		{/each}
	</datalist>
</div>
