<script lang="ts">
  /** "Schaarbeek/Schaerbeek" may go on two lines, but only after the slash if possible. */
  let { text }: { text: string } = $props();
</script>

{#each text.split('/') as part, i (i)}{#if i > 0}/<wbr />{/if}{part}{/each}
