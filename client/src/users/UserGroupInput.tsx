import React, { useId } from 'react';
import Input from '../common/Input';

interface Props {
  groups: string[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
}

export default function UserGroupInput({
  groups,
  value,
  onChange,
  placeholder,
  required,
}: Props) {
  const optionsId = useId();
  return (
    <label>
      Group
      <Input
        name="groupName"
        list={optionsId}
        maxLength={80}
        onChange={(event) => onChange(event.currentTarget.value)}
        placeholder={placeholder}
        required={required}
        value={value}
      />
      <datalist id={optionsId}>
        {groups.map((group) => (
          <option key={group} value={group} />
        ))}
      </datalist>
    </label>
  );
}
