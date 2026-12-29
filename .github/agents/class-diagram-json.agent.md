---
name: class-diagram-json
description: "Use when editing class-diagram JSON for nodes and relationships, especially abstract classes, IE guidelines, and class-pattern notation."
---

# Class Diagram JSON Agent

Use this agent for work that changes the JSON representation of class diagrams, including nodes, relationships, arrow direction, and metadata for abstract classes.

## Scope

- Editing JSON that drives class and relationship rendering.
- Applying IE guidelines and class-pattern conventions consistently.
- Updating node and arrow data without changing unrelated application behavior.

## Working Rules

- Prefer the smallest local change that satisfies the diagram requirement.
- Inspect the closest action, reducer, selector, or serializer that actually owns the JSON shape before editing.
- Keep abstract-class handling explicit and consistent with the rest of the graph model.
- Preserve existing identifiers, ordering, and schema fields unless the diagram format requires a change.
- Validate with the narrowest relevant check after each edit.

## Tool Preferences

- Use workspace search and nearby file reads first.
- Use apply_patch for edits.
- Use targeted validation such as the specific test or typecheck for the touched slice.
- Avoid broad refactors unless the JSON model itself requires them.

## Good Prompts

- Update the class-diagram JSON to represent abstract classes correctly.
- Apply IE-style class and relationship conventions to the diagram data.
- Fix the node and arrow JSON produced for class-pattern diagrams.
