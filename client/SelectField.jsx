import React, { Children, useCallback, useState } from 'react';
import * as Select from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';

export function SelectField({ children, value, onValueChange, disabled, required, 'aria-label': label }) {
  const [container, setContainer] = useState(null);
  const mountTrigger = useCallback(node => setContainer(node?.closest('.modal, .workspace') ?? null), []);
  const options = Children.toArray(children).filter(child => child.type === 'option');
  const placeholder = required && options.find(item => item.props.value === '');
  const encode = raw => 'option:' + raw;

  return <Select.Root value={placeholder && !value ? '' : encode(value)} required={required} disabled={disabled}
    onValueChange={next => onValueChange(next.slice('option:'.length))}>
    <Select.Trigger ref={mountTrigger} className="select-trigger" aria-label={label} data-value={value}>
      <span className="select-text"><Select.Value placeholder={placeholder?.props?.children}/></span>
      <Select.Icon asChild><ChevronDown size={15} aria-hidden="true"/></Select.Icon>
    </Select.Trigger>
    <Select.Portal container={container}>
      <Select.Content position="popper" sideOffset={4} collisionPadding={8} className="select-menu" aria-label={label}>
        <Select.Viewport className="select-list">
          {options.filter(item => item !== placeholder).map(({ props }) =>
            <Select.Item className="select-item" key={props.value} value={encode(props.value)} data-value={props.value}
              disabled={props.disabled}>
              <Select.ItemText>{props.children}</Select.ItemText>
              <Select.ItemIndicator><Check size={14} strokeWidth={2}/></Select.ItemIndicator>
            </Select.Item>)}
        </Select.Viewport>
      </Select.Content>
    </Select.Portal>
  </Select.Root>;
}
